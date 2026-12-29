import { vi } from "vitest";
import type { Filesystem, FsDirectory } from "@render/core";

/** Test helper: `navigator.storage` over any Filesystem, for tests that need the real store modules and a
 *  store that they can fail (`stubOpfs` is a store of its own, for text). The node env has none. */
export function stubStore(fs: Filesystem): void {
  const handle = (dir: FsDirectory): unknown => ({
    getDirectoryHandle: async (name: string, o?: { create?: boolean }) => handle(await dir.getDirectory(name, o)),
    getFileHandle: async (name: string, o?: { create?: boolean }) => {
      const file = await dir.getFile(name, o);
      return { getFile: () => file.getFile(), createWritable: () => file.writable() };
    },
    removeEntry: (name: string) => dir.remove(name),
    [Symbol.asyncIterator]: async function* () { for await (const e of dir.entries()) yield [e.name, { kind: e.kind }]; },
  });
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => handle(await fs.root()) } });
}

/** `fs`, which asks `on` before each change with its place, and after a failure there has not changed. Making a
 *  file, filling it, and removing are changes of their own, as in a browser: a page can die between them. A change waits for what `on` returns. */
export function watchedFs(fs: Filesystem, on: (change: string) => void | Promise<void>): Filesystem {
  const watch = (dir: FsDirectory, at: string): FsDirectory => ({
    getDirectory: async (name, o) => {
      const known = await dir.getDirectory(name).then(() => true, () => false);
      if (o?.create && !known) await on(`mkdir ${at}${name}`);
      return watch(await dir.getDirectory(name, o), `${at}${name}/`);
    },
    getFile: async (name, o) => {
      const known = await dir.getFile(name).then(() => true, () => false);
      if (o?.create && !known) await on(`create ${at}${name}`);
      const file = await dir.getFile(name, o);
      return {
        readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(),
        writable: async () => { const w = await file.writable(); return { write: (data) => w.write(data), close: async () => { await on(`fill ${at}${name}`); await w.close(); } }; },
      };
    },
    remove: async (name) => { await on(`remove ${at}${name}`); await dir.remove(name); },
    entries: () => dir.entries(),
  });
  return { root: async () => watch(await fs.root(), "") };
}
