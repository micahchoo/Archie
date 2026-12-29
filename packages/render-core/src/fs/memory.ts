// MemoryFilesystem — an in-memory backend behind the Filesystem seam (ADR-0003 storage / Q-5).
// Serves: unit tests (the persistence round-trip oracle) and the Playground working store
// (ephemeral OPFS-equivalent — UX-Q1). Donor pattern: anvil storage/backends/test.ts.

import { bufferedWritable } from "./buffered-writable.js";
import { addressOf, wholeFile } from "./lazy-file.js";
import type { Filesystem, FsDirectory, FsFile, FsWritable } from "./seam.js";

class MemFile implements FsFile {
  /** Only while this is still a file on the disk: callers look if it is there. */
  resolveUrl?: () => Promise<string>;
  constructor(
    public readonly name: string,
    private readonly keepBlobs: boolean,
    private content: Uint8Array<ArrayBuffer> | Blob = new Uint8Array(0),
  ) {}
  async readable(): Promise<ArrayBuffer> {
    return this.content instanceof Blob ? this.content.arrayBuffer() : this.content.slice().buffer;
  }
  async writable(): Promise<FsWritable> {
    const bytes = bufferedWritable((all) => { this.content = all; });
    if (!this.keepBlobs) return bytes;
    // Only a file that is one Blob is kept as that Blob. More parts are joined, as they always were.
    let whole: Blob | null = null;
    let empty = true;
    return {
      write: async (data) => {
        const first = empty;
        empty = false;
        if (first && data instanceof Blob) { whole = data; return; }
        if (whole) { await bytes.write(whole); whole = null; }
        await bytes.write(data);
      },
      close: async () => {
        if (whole) this.content = whole; else await bytes.close();
        const address = whole && addressOf(whole);
        if (address) this.resolveUrl = async () => address; else delete this.resolveUrl;
      },
    };
  }
  async getFile(): Promise<File> {
    // A file of the desktop has no bytes inside it, so it is read here. Who wants the address of a film asks `resolveUrl`.
    const kept = this.content instanceof Blob ? await wholeFile(this.content) : this.content.slice();
    return kept instanceof File && kept.name === this.name ? kept : new File([kept], this.name);
  }
  async size(): Promise<number> {
    return this.content instanceof Blob ? this.content.size : this.content.byteLength;
  }
}

class MemDir implements FsDirectory {
  private files = new Map<string, MemFile>();
  private dirs = new Map<string, MemDir>();
  constructor(private readonly keepBlobs: boolean) {}
  async getDirectory(name: string, opts?: { create?: boolean }): Promise<FsDirectory> {
    let d = this.dirs.get(name);
    if (d === undefined) {
      if (opts?.create !== true) throw new Error(`no such directory: ${name}`);
      d = new MemDir(this.keepBlobs);
      this.dirs.set(name, d);
    }
    return d;
  }
  async getFile(name: string, opts?: { create?: boolean }): Promise<FsFile> {
    let f = this.files.get(name);
    if (f === undefined) {
      if (opts?.create !== true) throw new Error(`no such file: ${name}`);
      f = new MemFile(name, this.keepBlobs);
      this.files.set(name, f);
    }
    return f;
  }
  async remove(name: string): Promise<void> {
    this.files.delete(name);
    this.dirs.delete(name);
  }
  async *entries(): AsyncIterable<{ name: string; kind: "file" | "directory" }> {
    for (const name of this.files.keys()) yield { name, kind: "file" };
    for (const name of this.dirs.keys()) yield { name, kind: "directory" };
  }
}

/**
 * An in-memory Filesystem. Each instance is an isolated root.
 *
 * `keepBlobs`: a file written as one Blob stays that Blob, and is read only when somebody reads the file.
 * A `File` from disk then costs no memory. The price is that the bytes are not captured: a browser refuses
 * to read a `File` after the file under it is changed or removed, so `readable()` can fail. Use it only for
 * a tree that you can build again. Without it a write captures the bytes, as FsWritable promises.
 *
 * `writeOnce`: the tree is made once and then only read, so its writer keeps no list for a run that stops (own-files.ts).
 */
export class MemoryFilesystem implements Filesystem {
  private readonly _root: MemDir;
  readonly writeOnce: boolean;
  constructor(opts: { keepBlobs?: boolean; writeOnce?: boolean } = {}) {
    this.writeOnce = opts.writeOnce ?? false;
    this._root = new MemDir(opts.keepBlobs ?? false);
  }
  async root(): Promise<FsDirectory> {
    return this._root;
  }
}
