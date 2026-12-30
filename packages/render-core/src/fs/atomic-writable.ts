// Atomic replace for the path-based backends (Tauri, Node). FSA and OPFS give it for free:
// `createWritable()` commits on close. A path API truncates and then writes, so a crash mid-flush
// straight to the destination would leave `library.json` or `manifest.json` cut short and unparseable.
//
// Platform-free: each backend passes its own primitives. Nothing here may import node:* or
// @tauri-apps/*, because fs/tauri.ts puts this module in the browser barrel.

import type { FsWritable } from "./seam.js";

/**
 * A streaming write handle. Its `write` follows the POSIX contract: it may commit FEWER bytes than
 * given and returns how many, so callers must loop (see `writeAllToHandle`).
 */
export interface WriteHandle {
  write(data: Uint8Array): Promise<number>;
  close(): Promise<void>;
}

/** The path primitives an atomic write needs. `open` creates or truncates. */
export interface AtomicWriteIo {
  open(path: string): Promise<WriteHandle>;
  writeFile(path: string, data: Uint8Array): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  remove(path: string): Promise<void>;
}

/** Drain ONE chunk fully into a streaming handle, looping over POSIX short writes (a bare call can
 *  silently truncate). */
export async function writeAllToHandle(handle: WriteHandle, chunk: Uint8Array): Promise<void> {
  let off = 0;
  while (off < chunk.byteLength) {
    const n = await handle.write(off === 0 ? chunk : chunk.subarray(off));
    if (n <= 0) throw new Error(`file write made no progress at byte ${off}/${chunk.byteLength}`);
    off += n;
  }
}

// Monotonic suffix for atomic-write temp files. Unique-per-process is sufficient: writes to any one
// path are serialized by the app's save-queue, and a temp exists only between writeFile and rename. It starts at the
// time, so a lower number is of an earlier start.
const FIRST = Date.now() * 1000;
let tmpSeq = FIRST;
/** `a.json.tmp-7` → `a.json`: the file that this one was to become. Null for any other name. An app that is killed
 *  between the write and the rename leaves one. */
export const tempFileOf = (name: string): string | null => /^(.+)\.tmp-\d+$/.exec(name)?.[1] ?? null;
/** Such a file of an earlier start. In a folder that only this app writes, nobody will finish it. */
export const isLeftOver = (name: string): boolean => tempFileOf(name) !== null && Number(name.slice(name.lastIndexOf("-") + 1)) < FIRST;

/**
 * Write a same-directory `{path}.tmp-{seq}`, then rename it over `path` on close(). The same directory
 * keeps the rename on one filesystem, which is what makes it atomic.
 *
 * Small string/ArrayBuffer writes buffer until close; the first Blob switches to streaming after
 * flushing those chunks. Every later chunk goes through the handle, preserving mixed-write order
 * without materializing large assets.
 */
export function atomicWritable(path: string, io: AtomicWriteIo): FsWritable {
  const tmp = `${path}.tmp-${tmpSeq++}`;
  const chunks: Uint8Array[] = [];
  let handle: WriteHandle | null = null;
  const discardTemp = async (): Promise<void> => {
    try {
      if (handle) await handle.close();
    } catch {
      /* handle may already be closed by a failed close() */
    }
    try {
      await io.remove(tmp);
    } catch {
      /* best-effort: temp may not exist if the first write itself failed */
    }
  };
  return {
    write: async (data) => {
      try {
        if (data instanceof Blob) {
          if (!handle) {
            handle = await io.open(tmp);
            // Switching to streaming must first preserve every earlier buffered chunk.
            for (const chunk of chunks) await writeAllToHandle(handle, chunk);
            chunks.length = 0;
          }
          const reader = data.stream().getReader();
          try {
            for (;;) {
              const { done, value } = await reader.read();
              if (done) break;
              await writeAllToHandle(handle, value);
            }
          } finally { reader.releaseLock(); }
        } else {
          const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data.slice(0));
          if (handle) await writeAllToHandle(handle, bytes);
          else chunks.push(bytes);
        }
      } catch (error) {
        await discardTemp();
        throw error;
      }
    },
    close: async () => {
      try {
        if (handle) {
          // Streamed path — the bytes are already in the temp; just close the handle.
          await handle.close();
        } else {
          // Buffered path (also the empty-write case: an eager getFile{create} touch that never
          // wrote produces a 0-byte file).
          const total = chunks.reduce((n, c) => n + c.byteLength, 0);
          const buf = new Uint8Array(total);
          let off = 0;
          for (const c of chunks) {
            buf.set(c, off);
            off += c.byteLength;
          }
          await io.writeFile(tmp, buf);
        }
        await io.rename(tmp, path);
      } catch (e) {
        await discardTemp();
        throw e;
      }
    },
  };
}
