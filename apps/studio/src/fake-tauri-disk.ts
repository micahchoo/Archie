import * as fsp from "node:fs/promises";
import type { TauriFsBridge } from "@render/core";

/** Test helper: the desktop's file bridge over the real disk, for tests of what a desktop file cannot do (it is
 *  read whole, and it has no `slice`). `reads` takes the path of each file that is read. */
export const diskBridge = (reads: string[] = []): TauriFsBridge => ({
  readFile: async (p) => { reads.push(p); return new Uint8Array(await fsp.readFile(p)); },
  writeFile: (p, data) => fsp.writeFile(p, data),
  open: async (p) => { const f = await fsp.open(p, "w"); return { write: async (d) => (await f.write(d)).bytesWritten, close: () => f.close() }; },
  rename: (from, to) => fsp.rename(from, to),
  mkdir: async (p) => { await fsp.mkdir(p, { recursive: true }); },
  readDir: async (p) => (await fsp.readdir(p, { withFileTypes: true })).map((e) => ({ name: e.name, isDirectory: e.isDirectory() })),
  remove: (p) => fsp.rm(p, { recursive: true }),
  exists: (p) => fsp.access(p).then(() => true, () => false),
  stat: async (p) => { const { size, mtimeMs } = await fsp.stat(p); return { size, mtimeMs }; },
  resolveUrl: (p) => `asset://${p}`,
});
