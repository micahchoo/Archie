// The real plugin-fs binding of TauriFilesystem (fs/tauri.ts), and where the desktop app keeps its library.
// Studio writes that library and the Viewer reads it, so both ask here. A subpath of its own, as fs/node.ts is:
// the barrel is on the first page of every reader, and no visitor of a website needs this.
//
// The @tauri-apps/* imports are LITERAL dynamic imports: Vite bundles each as its own lazy chunk, which the
// packaged app loads from its own files and a web page never asks for.
import { tauriFolderToRead, type TauriFsBridge, type TauriDirEntry, type TauriWriteHandle } from "./tauri.js";
import type { Filesystem } from "./seam.js";

/** Longest body of one native call. Each call holds a copy of its body on both sides, and the window
 *  cannot draw while the copy is made. */
const MAX_SLICE = 4 * 1024 * 1024;

/**
 * Create or empty `path` and append to it in slices of raw bytes.
 *
 * Not plugin-fs `FileHandle.write`: it puts the bytes inside a JSON object, so each byte becomes a decimal
 * number in text, and a large image stops the window for seconds. `writeFile` sends the same bytes as they
 * are. It returns no count, and it would write a body that arrived short without an error, so `close`
 * compares the size on disk with the bytes sent.
 */
export async function openRawHandle(fs: typeof import("@tauri-apps/plugin-fs"), path: string): Promise<TauriWriteHandle> {
  await fs.writeFile(path, new Uint8Array(0));
  let sent = 0;
  let failed = false;
  return {
    async write(data) {
      const slice = data.subarray(0, MAX_SLICE);
      try {
        // create: false — a file removed between two slices must fail, not start again without its first bytes.
        await fs.writeFile(path, slice, { append: true, create: false });
      } catch (e) {
        failed = true;
        throw e;
      }
      sent += slice.byteLength;
      return slice.byteLength;
    },
    async close() {
      // The caller already has the write's own error; a wrong size here would replace it.
      if (failed) return;
      const { size } = await fs.stat(path);
      if (size !== sent) throw new Error(`The file is not complete: ${size} of ${sent} bytes are on the disk.`);
    },
  };
}

/** Build the TauriFsBridge over @tauri-apps/plugin-fs — the 1:1 adapter the conformance test stands in for. */
export async function tauriFsBridge(): Promise<TauriFsBridge> {
  const fs = await import("@tauri-apps/plugin-fs");
  // convertFileSrc is captured here (the bridge build is async) so the SYNC resolveUrl below can call it.
  const { convertFileSrc } = await import("@tauri-apps/api/core");
  return {
    readFile: (path) => fs.readFile(path),
    async readPart(path, from, length) {
      const file = await fs.open(path, { read: true });
      try {
        await file.seek(from, fs.SeekMode.Start);
        const part = new Uint8Array(length);
        let got = 0;
        for (let n: number | null; got < length && (n = await file.read(part.subarray(got))) !== null; ) got += n;
        return part.subarray(0, got);
      } finally { await file.close(); }
    },
    writeFile: (path, data) => fs.writeFile(path, data),
    // Streaming write handle for the large-asset path (TauriFile.writable given a Blob). It may take fewer
    // bytes than given and returns how many, so render-core's writeAllToHandle loops it. See
    // .claude/rules/tauri-fs-seam.md.
    open: (path) => openRawHandle(fs, path),
    rename: (oldPath, newPath) => fs.rename(oldPath, newPath),
    mkdir: (path) => fs.mkdir(path, { recursive: true }),
    async readDir(path): Promise<TauriDirEntry[]> {
      return (await fs.readDir(path)).map((e) => ({ name: e.name, isDirectory: e.isDirectory }));
    },
    remove: (path) => fs.remove(path, { recursive: true }),
    exists: (path) => fs.exists(path),
    // stat WITHOUT reading — backs FsFile.size() + the stat-sized lazy getFile() (Archie-623e cap 2).
    stat: async (path) => { const { size, mtime } = await fs.stat(path); return { size, mtimeMs: mtime?.getTime() }; },
    // convertFileSrc → an asset:// URL the webview streams from disk with native byte-range seeking
    // (Archie-623e cap 3 — Phase-4 AV). Sync, per convertFileSrc; the assetProtocol scope + CSP already
    // permit it (.claude/rules/tauri-csp.md), so this spends the unused capability with no CSP change.
    resolveUrl: (path) => convertFileSrc(path),
  };
}

/** Default library root inside the OS app-data dir (the desktop analogue of OPFS-only "this browser"). */
export async function defaultLibraryRoot(): Promise<string> {
  const { appDataDir, join } = await import("@tauri-apps/api/path");
  return join(await appDataDir(), "library");
}

/** The library folder for a page that only reads it. Studio alone makes, migrates and repairs it. */
export async function defaultLibraryToRead(): Promise<Filesystem> {
  return tauriFolderToRead(await tauriFsBridge(), await defaultLibraryRoot());
}
