// A published copy that is opened and published again keeps its thumbnails and posters. The reader's grid
// otherwise loads each image at full size, and shows no picture for a video.
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import type { AObject, Library } from "../model/model.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { loadLibrary, publishLibrary, type PublishOptions } from "./site.js";

const NAMES = ["photo.png", "clip.mp4", "frame.mp4.jpg"];
const library = (names: string[], more: AObject[] = []): Library => ({
  id: asLibraryId("L"), title: "L",
  exhibits: [{ id: asExhibitId("a"), slug: "a", title: "A", objects: [
    ...names.map((name, i): AObject => ({
      id: asObjectId(`o${i}`), source: `/assets/${name}`, thumbnail: `/assets-thumb/${name}`, label: name,
      ...(name.endsWith(".mp4") ? { mediaType: "video" } : {}),
    })), ...more] }],
});
const bytes = (text: string) => async () => new TextEncoder().encode(text).buffer as ArrayBuffer;
const publish = (fs: Filesystem, lib: Library, over: PublishOptions = {}) =>
  publishLibrary(fs, lib, () => [], { getAsset: bytes("full size"), getThumbnail: async (_slug, name) => bytes(`thumbnail of ${name}`)(), ...over });

const dirOf = async (fs: Filesystem, sub: string) => (await (await fs.root()).getDirectory("a")).getDirectory(sub);
async function thumbs(fs: Filesystem): Promise<Record<string, string>> {
  const dir = await dirOf(fs, "assets-thumb"), found: Record<string, string> = {};
  for await (const { name } of dir.entries()) found[name] = new TextDecoder().decode(await (await dir.getFile(name)).readable());
  return found;
}
async function edit(fs: Filesystem, change: (manifest: { items: Record<string, unknown>[] }) => void): Promise<void> {
  const file = await (await (await fs.root()).getDirectory("a")).getFile("manifest.json");
  const manifest = JSON.parse(new TextDecoder().decode(await file.readable()));
  change(manifest);
  const w = await file.writable(); await w.write(JSON.stringify(manifest)); await w.close();
}
const loaded = async (fs: Filesystem) => (await loadLibrary(fs)).library.exhibits[0]!.objects;
const refs = async (fs: Filesystem) => (await loaded(fs)).map((o) => o.thumbnail);
const WORKING = NAMES.map((name) => `/assets-thumb/${name}`);

let site: MemoryFilesystem;
beforeEach(() => { site = new MemoryFilesystem(); });

describe.each(["", "https://u.gh.io/lib/"])("a copy published for the address %j", (baseUrl) => {
  it("has the same thumbnails after it is opened and published again", async () => {
    await publish(site, library(NAMES), { baseUrl });
    const again = new MemoryFilesystem();
    const { danglingRefs } = await publish(again, (await loadLibrary(site)).library, { baseUrl: "https://new.example/" });
    expect(await thumbs(again)).toEqual(await thumbs(site));
    expect(Object.keys(await thumbs(again)).sort()).toEqual(["clip.mp4.jpg", "frame.mp4.jpg", "photo.png"]);
    expect(danglingRefs).toEqual([]);
  });

  it("gives back the poster that an older Archie named after its video", async () => {
    await publish(site, library(NAMES), { baseUrl });
    const dir = await dirOf(site, "assets-thumb");
    await dir.remove("clip.mp4.jpg");
    const w = await (await dir.getFile("clip.mp4", { create: true })).writable(); await w.write("poster"); await w.close();
    await edit(site, (m) => { m.items[1]!.thumbnail = [{ id: `${baseUrl}a/assets-thumb/clip.mp4`, type: "Image" }]; });
    expect(await refs(site)).toEqual(WORKING);
  });
});

it("gives back no thumbnail whose file is gone", async () => {
  await publish(site, library(NAMES));
  await (await dirOf(site, "assets-thumb")).remove("photo.png");
  expect(await refs(site)).toEqual([undefined, ...WORKING.slice(1)]);
  await (await (await site.root()).getDirectory("a")).remove("assets-thumb");
  expect(await refs(site)).toEqual([undefined, undefined, undefined]);
});

it("finds the thumbnails in a folder whose manifest lost them", async () => {
  await publish(site, library(NAMES));
  await edit(site, (m) => { for (const item of m.items) delete item.thumbnail; });
  expect(await refs(site)).toEqual(WORKING);
});

it("leaves linked and IIIF images as they are", async () => {
  const linked: AObject[] = [
    { id: asObjectId("l1"), source: "https://x.example/big.jpg", label: "linked" },
    { id: asObjectId("l2"), source: "https://iiif.example/iiif/2/page", label: "IIIF" },
    { id: asObjectId("l3"), source: "https://x.example/other.jpg", thumbnail: "https://y.example/assets-thumb/other.jpg", label: "linked, with a thumbnail" },
  ];
  await publish(site, library(NAMES, linked));
  // A file here with the name of a linked image is not its thumbnail.
  const w = await (await (await dirOf(site, "assets-thumb")).getFile("big.jpg", { create: true })).writable(); await w.write("x"); await w.close();
  expect((await loaded(site)).slice(3).map((o) => [o.source, o.thumbnail])).toEqual(linked.map((o) => [o.source, o.thumbnail]));
});

it("does not call a library whole when its thumbnails cannot be listed", async () => {
  await publish(site, library(NAMES));
  await expect(loadLibrary(watched(site, () => {}, new Error("the disk did not answer")))).rejects.toThrow("the disk did not answer");
});

it("looks for the thumbnails once for each exhibit, not once for each image", async () => {
  const count = async (images: number) => {
    const fs = new MemoryFilesystem(), ops: string[] = [];
    await publish(fs, library(Array.from({ length: images }, (_, i) => `p${i}.png`)));
    await loadLibrary(watched(fs, (op) => ops.push(op)));
    return ops.filter((op) => op.includes("assets-thumb"));
  };
  expect(await count(40)).toEqual(["open a/assets-thumb", "list a/assets-thumb"]);
  expect(await count(1)).toEqual(await count(40));
});

it("asks which thumbnails are stored once for each exhibit, and only when a name is missing and images are written", async () => {
  const asked: string[] = [];
  const thumbnailNames = async (slug: string) => { asked.push(slug); return new Set(["p0.png", "p2.png"]); };
  const names = ["p0.png", "p1.png", "p2.png"], nameless = library(names);
  for (const o of nameless.exhibits[0]!.objects) delete o.thumbnail;
  await publish(site, library(names), { thumbnailNames });
  expect(asked).toEqual([]);
  await publish(site, nameless, { thumbnailNames, incremental: { exhibits: new Set(["a"]), reassets: new Set() } });
  expect(asked).toEqual([]);
  const again = new MemoryFilesystem();
  await publish(again, nameless, { thumbnailNames });
  expect(asked).toEqual(["a"]);
  expect(Object.keys(await thumbs(again))).toEqual(["p0.png", "p2.png"]);
});

/** `fs`, which tells of each directory opened or listed and each file looked up. */
function watched(fs: Filesystem, on: (op: string) => void, listFails?: Error): Filesystem {
  const watch = (dir: FsDirectory, at: string): FsDirectory => ({
    getDirectory: (name, o) => { on(`open ${at}${name}`); return dir.getDirectory(name, o).then((d) => watch(d, `${at}${name}/`)); },
    getFile: (name, o) => { on(`file ${at}${name}`); return dir.getFile(name, o); },
    remove: (name) => dir.remove(name),
    entries: () => { on(`list ${at.slice(0, -1)}`); if (listFails && at.endsWith("assets-thumb/")) throw listFails; return dir.entries(); },
  });
  return { root: async () => watch(await fs.root(), "") };
}
