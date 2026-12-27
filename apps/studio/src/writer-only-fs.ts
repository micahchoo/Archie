// Directories that only the writing tab may change (Issue 22): the library's own store, and the bound folder.
// Every Studio tab opens the same store, so the store itself asks for the writer role. A check at each
// caller was not enough: a read-only tab could still delete, and a save queued before the role was lost
// still ran. A write asks twice, because the role can go while the bytes stream; nothing lands before
// close(). Creating a directory is free: openers create the path that they read, and an empty one says nothing.
import type { Filesystem, FsDirectory, FsFile } from "@render/core";
import { assertMayPersist } from "./save-queue.svelte.js";

function writerFile(file: FsFile): FsFile {
  return {
    readable: () => file.readable(),
    getFile: () => file.getFile(),
    size: () => file.size(),
    ...(file.resolveUrl ? { resolveUrl: () => file.resolveUrl!() } : {}),
    writable: async () => {
      assertMayPersist();
      const w = await file.writable();
      return { write: (data) => w.write(data), close: async () => { assertMayPersist(); await w.close(); } };
    },
  };
}

export function writerDir(dir: FsDirectory): FsDirectory {
  return {
    entries: () => dir.entries(),
    getDirectory: async (name, opts) => writerDir(await dir.getDirectory(name, opts)),
    getFile: async (name, opts) => {
      if (opts?.create) assertMayPersist(); // creating a file already stores an empty one
      return writerFile(await dir.getFile(name, opts));
    },
    remove: async (name) => { assertMayPersist(); await dir.remove(name); },
  };
}

export const writerFs = (fs: Filesystem): Filesystem => ({ root: async () => writerDir(await fs.root()) });
