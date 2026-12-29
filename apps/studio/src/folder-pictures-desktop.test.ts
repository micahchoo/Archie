// The desktop's files have no `slice`, and are read whole. An autosave that asks for the end of a picture must get it
// there too, by a short read: with an error it would write every picture again, and nobody would notice. Both sides are
// here the desktop's bridge over a real disk: the library that Archie keeps, and the linked folder.
import { mkdtemp, open, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { TauriFilesystem, publishLibrary, type Library, type PublishOptions } from "@render/core";
import { diskBridge } from "./fake-tauri-disk.js";

let dir: string;
const reads: string[] = [], parts: [string, number][] = [], written: string[] = [];
const bridge = diskBridge(reads), PICTURE = 300_000;
const at = (path: string) => new TauriFilesystem({
  ...bridge,
  readPart: (p, from, length) => { parts.push([p, length]); return bridge.readPart(p, from, length); },
  rename: (from, to) => { written.push(to); return bridge.rename(from, to); },
}, join(dir, path));
const library = (title: string) => ({ id: "l", title: "L", exhibits: [{ id: "x", slug: "e", title, objects: ["a", "b"].map((id) => ({ id, label: id, source: `/assets/${id}.jpg`, width: 10, height: 10 })) }] }) as unknown as Library;
const media: PublishOptions = { getAsset: async (_, name) => (await (await at("store").root()).getFile(name)).getFile() };
const save = async (title: string, more: PublishOptions = {}) => {
  reads.length = parts.length = written.length = 0;
  await publishLibrary(at("folder"), library(title), () => [], { ...media, ...more });
  return written.filter((path) => path.endsWith(".jpg")).map((path) => path.split("/").pop());
};

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "archie-desktop-"));
  for (const [k, name] of ["a.jpg", "b.jpg"].entries()) {
    const w = await (await (await at("store").root()).getFile(name, { create: true })).writable();
    await w.write(new Uint8Array(PICTURE).map((_, i) => 1 + (i * (7 + k)) % 250).buffer);
    await w.close();
  }
  await save("One");
});
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 20 }));

it("leaves the pictures, and reads only the last 4 KB of each", async () => {
  expect(await save("Two", { leaveSame: true })).toEqual([]);
  expect(reads.filter((path) => path.endsWith(".jpg"))).toEqual([]);
  expect(parts.map(([, length]) => length)).toEqual([4096, 4096, 4096, 4096]); // ours and the folder's, for two pictures
});

it("writes one again whose end never came to the disk", async () => {
  const path = join(dir, "folder/e/assets/a.jpg"), file = await open(path, "r+");
  await file.write(new Uint8Array(4096), 0, 4096, PICTURE - 4096);
  await file.close();
  expect((await stat(path)).size).toBe(PICTURE);
  expect(await save("Two", { leaveSame: true })).toEqual(["a.jpg"]);
  expect(await readFile(path)).toEqual(await readFile(join(dir, "store/a.jpg")));
});

it("a Save writes them all", async () => {
  expect((await save("Two")).sort()).toEqual(["a.jpg", "b.jpg"]);
});
