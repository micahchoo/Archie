// The poster of a recording is a JPEG. In a published tree it has a picture's name, because a host takes the
// type from the name and WebKit does not draw a picture that is sent as video/mp4.
import { resolveObjectURL } from "node:buffer";
import { expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Library } from "../model/model.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { loadPortableExhibit } from "./portable.js";
import { publishLibrary, type PublishOptions } from "./site.js";

const BASE = "https://u.gh.io/lib/";
const JPEG = "jpeg bytes";
const library = (...names: string[]): Library => ({
  id: asLibraryId("L"), title: "L",
  exhibits: [{ id: asExhibitId("e1"), slug: "a", title: "A", objects: names.map((name, i) => ({
    id: asObjectId(`o${i}`), source: `/assets/${name}`, thumbnail: `/assets-thumb/${name}`, label: name,
    ...(/\.(mp4|webm|MOV)$/.test(name) ? { mediaType: "video" as const } : {}),
  })) }],
});
const bytes = (text: string) => async () => new TextEncoder().encode(text).buffer as ArrayBuffer;
const publish = (fs: MemoryFilesystem, lib: Library, over: PublishOptions = {}) =>
  publishLibrary(fs, lib, () => [], { baseUrl: BASE, getAsset: bytes("film"), getThumbnail: bytes(JPEG), ...over });
const thumbDir = async (fs: MemoryFilesystem) => (await (await fs.root()).getDirectory("a")).getDirectory("assets-thumb");
async function thumbs(fs: MemoryFilesystem): Promise<string[]> {
  const names: string[] = [];
  for await (const e of (await thumbDir(fs)).entries()) names.push(e.name);
  return names.sort();
}
const manifest = async (fs: MemoryFilesystem) => JSON.parse(new TextDecoder().decode(await (await (await (await fs.root()).getDirectory("a")).getFile("manifest.json")).readable()));
/** A tree from an Archie that gave the poster the recording's name. */
async function olderTree(film = "clip.mp4"): Promise<MemoryFilesystem> {
  const fs = new MemoryFilesystem();
  await publish(fs, library(film));
  const dir = await thumbDir(fs);
  for (const name of await thumbs(fs)) await dir.remove(name);
  const w = await (await dir.getFile(film, { create: true })).writable();
  await w.write(JPEG); await w.close();
  const m = await manifest(fs);
  m.items[0].thumbnail = [{ id: `${BASE}a/assets-thumb/${film}`, type: "Image" }];
  const mw = await (await (await (await fs.root()).getDirectory("a")).getFile("manifest.json", { create: true })).writable();
  await mw.write(JSON.stringify(m)); await mw.close();
  await (await fs.root()).remove("archie-files.json"); // that Archie wrote no list
  return fs;
}

it("publishes a poster under a picture's name, and says that it is a JPEG", async () => {
  const fs = new MemoryFilesystem();
  const { danglingRefs } = await publish(fs, library("clip.mp4", "clip.webm", "clip.MOV", "photo.png"));
  expect(await thumbs(fs)).toEqual(["clip.MOV.jpg", "clip.mp4.jpg", "clip.webm.jpg", "photo.png"]);
  expect((await manifest(fs)).items.map((c: { thumbnail: unknown[] }) => c.thumbnail[0])).toEqual([
    { id: `${BASE}a/assets-thumb/clip.mp4.jpg`, type: "Image", format: "image/jpeg" },
    { id: `${BASE}a/assets-thumb/clip.webm.jpg`, type: "Image", format: "image/jpeg" },
    { id: `${BASE}a/assets-thumb/clip.MOV.jpg`, type: "Image", format: "image/jpeg" },
    { id: `${BASE}a/assets-thumb/photo.png`, type: "Image" },
  ]);
  expect(danglingRefs).toEqual([]);
});

it.each<[string, () => Promise<MemoryFilesystem>]>([
  ["a new copy", async () => { const fs = new MemoryFilesystem(); await publish(fs, library("clip.mp4")); return fs; }],
  ["a copy from an older Archie", () => olderTree()],
])("opens the poster of %s as a picture", async (_name, tree) => {
  const { exhibit, revoke } = await loadPortableExhibit(await tree(), "a");
  const poster = resolveObjectURL(exhibit.objects[0]!.thumbnail!)!;
  expect([poster.type, await poster.text()]).toEqual(["image/jpeg", JPEG]);
  expect(resolveObjectURL(exhibit.objects[0]!.source)!.type).toBe("video/mp4");
  revoke();
});

it("keeps the poster of an older folder when only the text is written again, and still finds it", async () => {
  const fs = await olderTree();
  const { danglingRefs } = await publish(fs, library("clip.mp4"), { incremental: { exhibits: new Set(["a"]), reassets: new Set() } });
  expect(await thumbs(fs)).toEqual(["clip.mp4"]);
  expect((await manifest(fs)).items[0].thumbnail[0]).toEqual({ id: `${BASE}a/assets-thumb/clip.mp4`, type: "Image", format: "image/jpeg" });
  expect(danglingRefs).toEqual([]);
});

it("removes the poster with its recording, under the older name too", async () => {
  const film = "01KX0000000000000000000001-clip.mp4"; // Archie's own kind of name
  const fs = await olderTree(film);
  await publish(fs, library(film, "photo.png"));
  expect(await thumbs(fs)).toEqual([film, `${film}.jpg`, "photo.png"]);
  await publish(fs, library("photo.png"), { removedObjects: [{ slug: "a", objId: "o0", assetName: film }] });
  expect(await thumbs(fs)).toEqual(["photo.png"]);
});
