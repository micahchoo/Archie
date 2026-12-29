// TauriFilesystem — the Tauri desktop backend behind the Filesystem seam (ADR-0003 storage / Q-5).
// The desktop analogue of FsaFilesystem: a native folder on disk is the canonical store, written
// in place. Tauri's webview is Chromium only on Windows (WKWebView/WebKitGTK elsewhere), so the
// FSA + OPFS paths are unreliable under it; this single native backend behaves identically on all
// three OSes and replaces the whole capability dance (see fs/binding.ts) when running under Tauri.
//
// Like memory.ts / fsa.ts this stays PURE and headless: it talks to a small injected `TauriFsBridge`
// (path-based — a structural subset of @tauri-apps/plugin-fs) rather than importing the plugin. That
// keeps render-core dependency-free and lets the conformance suite prove the path/dir/file logic in
// Node CI (bind the bridge to node:fs) without a Rust toolchain. The real plugin-fs binding is a
// 1:1 adapter and is fs/desktop.ts, a subpath export (`@render/core/desktop`) that only the apps load.

import type { Filesystem, FsDirectory, FsFile, FsWritable } from "./seam.js";
import { atomicWritable, type WriteHandle } from "./atomic-writable.js";
import { lazyFile } from "./lazy-file.js";
import { assertSafeName, joinPath } from "./names.js";

/** One directory entry as reported by the platform. Mirrors plugin-fs `DirEntry`. */
export interface TauriDirEntry {
  name: string;
  isDirectory: boolean;
}

// Studio drains its own plugin-fs handles (the streaming zip save, the video sidecar) the same way.
export { writeAllToHandle, type WriteHandle as TauriWriteHandle } from "./atomic-writable.js";

/**
 * The minimal path-based filesystem surface this backend needs. A structural subset of
 * @tauri-apps/plugin-fs; also implementable over node:fs (the conformance binding). Paths are
 * absolute and use "/" separators (Rust std::path and node accept these on every OS we target).
 */
export interface TauriFsBridge {
  readFile(path: string): Promise<Uint8Array>;
  /** `length` bytes from `from` on; fewer where the file ends. Not the whole file: a save looks at the end of each picture. */
  readPart(path: string, from: number, length: number): Promise<Uint8Array>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  /**
   * Open a path for STREAMING writes (create + truncate), returning a handle whose `write` is
   * driven chunk-by-chunk. The large-asset write path (TauriFile.writable given a Blob) uses this
   * so a multi-GB asset never fully buffers in heap. Small JSON writes stay on `writeFile`.
   * Adding this method means BOTH implementers move in lockstep (the real plugin-fs adapter in
   * fs/desktop.ts and the node:fs conformance bridge in tauri.test.ts) — tsc is the
   * gate that catches a missed one (.claude/rules/tauri-fs-seam.md).
   */
  open(path: string): Promise<WriteHandle>;
  /** Atomically replace `newPath` with `oldPath` (both absolute, same directory — see atomicWritable). */
  rename(oldPath: string, newPath: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  readDir(path: string): Promise<TauriDirEntry[]>;
  /** Recursive remove of a file or directory. Must reject if the path is missing. */
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  /**
   * File metadata WITHOUT reading content — plugin-fs `stat(path)`. Backs the seam's `FsFile.size()`
   * (Archie-623e capability 2) and the stat-sized lazy `getFile()`, so metadata never pulls a multi-GB
   * asset into heap. node:fs `stat` is the conformance double. Adding this method moves BOTH
   * implementers in lockstep (real plugin-fs adapter + node bridge) — tsc is the gate (tauri-fs-seam).
   * `mtimeMs` = when the content last changed, where the system says it.
   */
  stat(path: string): Promise<{ size: number; mtimeMs?: number | undefined }>;
  /**
   * Turn an absolute path into a URL a webview element can load DIRECTLY — plugin `convertFileSrc`
   * (an `asset://…` / `http://asset.localhost/…` URL the webview streams from disk with native
   * byte-range seeking). This is where the app's `convertFileSrc` threads into the seam's OPTIONAL
   * `FsFile.resolveUrl?()` (Archie-623e capability 3, Tauri-only). Synchronous (convertFileSrc is).
   * BOTH implementers move in lockstep (real adapter in fs/desktop.ts, node conformance
   * double in tauri.test.ts) — tsc is the gate (tauri-fs-seam).
   */
  resolveUrl(path: string): string;
}

// Name containment (`assertSafeName`) is shared with the HTTP backend — plugin-fs path-joins raw,
// so an untrusted segment (e.g. an exhibit slug carried in a `.archie.zip`) could otherwise
// `..`-traverse out of the library root. Every TauriDir method that joins a caller-supplied name
// onto a real path calls it first — see fs/names.ts.

class TauriFile implements FsFile {
  constructor(
    private readonly bridge: TauriFsBridge,
    private readonly path: string,
    readonly name: string,
  ) {}

  async readable(): Promise<ArrayBuffer> {
    // slice() detaches a right-sized copy so callers never see the bridge's backing buffer.
    const copy = (await this.bridge.readFile(this.path)).slice();
    return copy.buffer;
  }

  async writable(): Promise<FsWritable> {
    return atomicWritable(this.path, this.bridge);
  }

  async getFile(): Promise<File> {
    // LAZY (Archie-623e seam contract): stat for the size, defer the byte read. NEVER readFile() here —
    // the no-materialize proof (tauri.test.ts) spies that getFile() triggers zero content reads.
    const { size, mtimeMs } = await this.bridge.stat(this.path);
    return lazyFile(this.name, size, async () => (await this.bridge.readFile(this.path)).slice(), (from, length) => this.bridge.readPart(this.path, from, length), mtimeMs, this.bridge.resolveUrl(this.path));
  }

  async size(): Promise<number> {
    return (await this.bridge.stat(this.path)).size;
  }

  async resolveUrl(): Promise<string | undefined> {
    // convertFileSrc (via the bridge) → an asset:// URL the webview streams natively (Phase 4 AV).
    return this.bridge.resolveUrl(this.path);
  }
}

class TauriDir implements FsDirectory {
  constructor(
    private readonly bridge: TauriFsBridge,
    private readonly path: string,
  ) {}

  async getDirectory(name: string, opts?: { create?: boolean }): Promise<FsDirectory> {
    assertSafeName(name);
    const childPath = joinPath(this.path, name);
    if (opts?.create === true) {
      await this.bridge.mkdir(childPath); // idempotent (recursive)
    } else if (!(await this.bridge.exists(childPath))) {
      throw new Error(`no such directory: ${name}`);
    }
    return new TauriDir(this.bridge, childPath);
  }

  async getFile(name: string, opts?: { create?: boolean }): Promise<FsFile> {
    assertSafeName(name);
    const childPath = joinPath(this.path, name);
    if (!(await this.bridge.exists(childPath))) {
      if (opts?.create !== true) throw new Error(`no such file: ${name}`);
      // Eager-touch an empty file so it exists before the first write (matches FSA's
      // getFileHandle({create:true})). Existing files are left intact — never truncated here.
      await this.bridge.writeFile(childPath, new Uint8Array(0));
    }
    return new TauriFile(this.bridge, childPath, name);
  }

  async remove(name: string): Promise<void> {
    assertSafeName(name);
    const childPath = joinPath(this.path, name);
    // Asked first, because plugin-fs rejects with a localized string that says nothing callers can match.
    if (!(await this.bridge.exists(childPath))) throw new Error(`no such file: ${name}`);
    await this.bridge.remove(childPath);
  }

  async *entries(): AsyncIterable<{ name: string; kind: "file" | "directory" }> {
    for (const e of await this.bridge.readDir(this.path)) {
      yield { name: e.name, kind: e.isDirectory ? "directory" : "file" };
    }
  }
}

/** A Tauri-backed Filesystem rooted at an absolute folder path. */
export class TauriFilesystem implements Filesystem {
  constructor(
    private readonly bridge: TauriFsBridge,
    private readonly rootPath: string,
  ) {}

  async root(): Promise<FsDirectory> {
    await this.bridge.mkdir(this.rootPath); // ensure the root exists (idempotent, recursive)
    return new TauriDir(this.bridge, this.rootPath);
  }
}

/**
 * The folder at `rootPath`, for a page that only reads it. No write reaches the disk, and a folder that is not
 * there is absent, where `TauriFilesystem` makes it.
 */
export function tauriFolderToRead(bridge: TauriFsBridge, rootPath: string): Filesystem {
  const refuse = async (): Promise<never> => { throw new Error("This folder is open to read only."); };
  // Each method by name, so that a new one that writes cannot come along unseen.
  const reads: TauriFsBridge = {
    readFile: (path) => bridge.readFile(path),
    readPart: (path, from, length) => bridge.readPart(path, from, length),
    readDir: (path) => bridge.readDir(path),
    exists: (path) => bridge.exists(path),
    stat: (path) => bridge.stat(path),
    resolveUrl: (path) => bridge.resolveUrl(path),
    writeFile: refuse, open: refuse, rename: refuse, mkdir: refuse, remove: refuse,
  };
  return {
    async root() {
      if (!(await bridge.exists(rootPath))) throw new Error(`no such directory: ${rootPath}`);
      return new TauriDir(reads, rootPath);
    },
  };
}
