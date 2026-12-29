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

/** The bytes of all files. */
export async function sizeOf(fs: Filesystem): Promise<number> {
  const of = async (dir: FsDirectory): Promise<number> => {
    let all = 0;
    for await (const { name, kind } of dir.entries()) all += kind === "directory" ? await of(await dir.getDirectory(name)) : (await (await dir.getFile(name)).readable()).byteLength;
    return all;
  };
  return of(await fs.root());
}
/** `fs` on a device that has `space` bytes. As in Chromium, a file is written beside the old one, which goes only when the
 *  new one is complete. So also a file that gets smaller needs room. */
export function limitedFs(fs: Filesystem, space: () => number): Filesystem {
  let writing = 0;
  const limit = (dir: FsDirectory): FsDirectory => ({
    getDirectory: async (name, o) => limit(await dir.getDirectory(name, o)),
    getFile: async (name, o) => {
      const file = await dir.getFile(name, o);
      return {
        readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(),
        writable: async () => {
          const w = await file.writable();
          let mine = 0;
          const done = () => { writing -= mine; mine = 0; };
          return {
            write: async (data) => {
              const size = (await new Response(data as BodyInit).arrayBuffer()).byteLength;
              mine += size; writing += size;
              if (space() < Infinity && await sizeOf(fs) + writing > space()) { done(); throw new DOMException("full", "QuotaExceededError"); }
              await w.write(data);
            },
            close: async () => { try { await w.close(); } finally { done(); } },
          };
        },
      };
    },
    remove: (name) => dir.remove(name),
    entries: () => dir.entries(),
  });
  return { root: async () => limit(await fs.root()) };
}
