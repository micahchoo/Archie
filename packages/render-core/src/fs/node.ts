// NodeFilesystem — a real node:fs directory backend behind the Filesystem seam (ADR-0003 storage / Q-5).
// The Node-side sibling of FsaFilesystem/TauriFilesystem: an absolute folder on disk is the canonical
// store, written in place. Serves the script toolbelt (scripts/*.mts — the verify/republish/deposit
// bridges re-pointed onto it, Phase 1 Wave 1) and the conformance suite's real-disk proof: anything
// that runs OUTSIDE a browser/desktop webview and needs a genuine writable directory. node:fs/promises
// is the platform surface, so this module is Node-only by construction — every other backend stays
// headless (see index.ts for the export contract).
//
// The same disciplines the other path-joining backends re-establish for themselves (tauri-fs-seam):
//   • Name containment — every caller-supplied segment is `assertSafeName`-checked before it joins a
//     real path, so an untrusted segment (`..`, `a/b`, NUL) cannot escape the root (fs/names.ts).
//   • Absent vs failed (render-core-data-integrity contract #2) — ENOENT is translated to the seam's
//     canonical `no such (file|directory)` phrasing (fs/seam.ts isNotFound); anything else (EACCES,
//     ENOSPC, a torn read) propagates as a FAILURE, never absence.
//   • Atomic writes — `writable()` commits via a same-dir temp + rename (fs/atomic-writable.ts), so
//     a crash mid-flush never leaves the destination truncated; Blob writes STREAM through a file
//     handle so a multi-GB asset never fully buffers in heap.
//   • Lazy getFile() — stat for the size, defer the byte read (Archie-623e seam contract): the
//     large-media publish path depends on getFile() never pre-materializing bytes into the JS heap.

import * as fsp from "node:fs/promises";
import type { Filesystem, FsDirectory, FsFile, FsWritable } from "./seam.js";
import { atomicWritable, type AtomicWriteIo } from "./atomic-writable.js";
import { lazyFile } from "./lazy-file.js";
import { assertSafeName, joinPath } from "./names.js";

/** Does the path exist? ENOENT → false (absent); any other stat fault (EACCES, ENOSPC) → rethrown (failed). */
async function exists(path: string): Promise<boolean> {
  try {
    await fsp.access(path);
    return true;
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") return false;
    throw e;
  }
}

/** The node:fs primitives behind an atomic write. */
const nodeWriteIo: AtomicWriteIo = {
  async open(path) {
    const fh = await fsp.open(path, "w");
    return { write: async (data) => (await fh.write(data)).bytesWritten, close: () => fh.close() };
  },
  writeFile: (path, data) => fsp.writeFile(path, data),
  rename: (oldPath, newPath) => fsp.rename(oldPath, newPath),
  remove: (path) => fsp.rm(path),
};

async function readPart(path: string, from: number, length: number): Promise<Uint8Array> {
  const file = await fsp.open(path, "r");
  try {
    const { buffer, bytesRead } = await file.read(new Uint8Array(length), 0, length, from);
    return buffer.subarray(0, bytesRead);
  } finally { await file.close(); }
}

class NodeFile implements FsFile {
  constructor(
    private readonly path: string,
    readonly name: string,
  ) {}

  async readable(): Promise<ArrayBuffer> {
    // `new Uint8Array(buffer)` copies into a right-sized fresh buffer — callers never see the fs read buffer.
    return new Uint8Array(await fsp.readFile(this.path)).buffer;
  }

  async writable(): Promise<FsWritable> {
    return atomicWritable(this.path, nodeWriteIo);
  }

  async getFile(): Promise<File> {
    // LAZY (Archie-623e seam contract): stat for the size, defer the byte read. NEVER readFile() here.
    const { size, mtimeMs } = await fsp.stat(this.path);
    return lazyFile(this.name, size, async () => new Uint8Array(await fsp.readFile(this.path)), (from, length) => readPart(this.path, from, length), mtimeMs);
  }

  async size(): Promise<number> {
    return (await fsp.stat(this.path)).size;
  }
}

class NodeDir implements FsDirectory {
  constructor(private readonly path: string) {}

  async getDirectory(name: string, opts?: { create?: boolean }): Promise<FsDirectory> {
    assertSafeName(name);
    const childPath = joinPath(this.path, name);
    if (opts?.create === true) {
      await fsp.mkdir(childPath, { recursive: true }); // idempotent (recursive), like FSA/tauri
    } else if (!(await exists(childPath))) {
      throw new Error(`no such directory: ${name}`);
    }
    return new NodeDir(childPath);
  }

  async getFile(name: string, opts?: { create?: boolean }): Promise<FsFile> {
    assertSafeName(name);
    const childPath = joinPath(this.path, name);
    if (!(await exists(childPath))) {
      if (opts?.create !== true) throw new Error(`no such file: ${name}`);
      // Eager-touch an empty file so it exists before the first write (matches FSA's
      // getFileHandle({create:true}) and the Tauri backend). Existing files are left intact.
      await fsp.writeFile(childPath, new Uint8Array(0));
    }
    return new NodeFile(childPath, name);
  }

  async remove(name: string): Promise<void> {
    assertSafeName(name);
    await fsp.rm(joinPath(this.path, name), { recursive: true });
  }

  async *entries(): AsyncIterable<{ name: string; kind: "file" | "directory" }> {
    for (const e of await fsp.readdir(this.path, { withFileTypes: true })) {
      yield { name: e.name, kind: e.isDirectory() ? "directory" : "file" };
    }
  }
}

/** A node:fs-backed Filesystem rooted at an absolute folder path. */
export class NodeFilesystem implements Filesystem {
  constructor(
    /** Absolute directory path — the canonical store, written in place. */
    private readonly rootPath: string,
  ) {}

  async root(): Promise<FsDirectory> {
    await fsp.mkdir(this.rootPath, { recursive: true }); // ensure the root exists (idempotent, recursive)
    return new NodeDir(this.rootPath);
  }
}
