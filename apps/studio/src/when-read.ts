// A part of a tree that is made when somebody first reads it.
import type { Filesystem, FsDirectory } from "@render/core";

/** `fs`, but the first read of a file in a folder `slug` at its top waits for `make(slug)`, for each folder of `late`.
 *  One is made at a time, because each also writes the files at the top. A folder in it is not a file of it: the picture of a card is read there, and does not wait. */
export function madeWhenRead(fs: Filesystem, late: ReadonlySet<string>, make: (slug: string) => Promise<unknown>): Filesystem {
  const making = new Map<string, Promise<unknown>>();
  let last: Promise<unknown> = Promise.resolve();
  const made = (slug: string) => {
    let job = making.get(slug);
    if (!job) { making.set(slug, job = last.then(() => make(slug))); last = job.catch(() => making.delete(slug)); } // the next read tries again
    return job;
  };
  /** Without a loss of what the directory has besides: its methods are on a class. */
  const withRead = (dir: FsDirectory, more: Partial<FsDirectory>): FsDirectory => ({
    getDirectory: (...a) => dir.getDirectory(...a), getFile: (...a) => dir.getFile(...a), remove: (...a) => dir.remove(...a), entries: () => dir.entries(), ...more,
  });
  return {
    root: async () => {
      const top = await fs.root();
      return withRead(top, { getDirectory: async (slug, opts) => {
        const dir = await top.getDirectory(slug, opts);
        return late.has(slug) ? withRead(dir, { getFile: async (name, more) => { await made(slug); return dir.getFile(name, more); } }) : dir;
      } });
    },
  };
}
