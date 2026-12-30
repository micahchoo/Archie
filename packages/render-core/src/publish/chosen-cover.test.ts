// "Use as cover": the author names an item of the exhibit, and its picture stands for the exhibit everywhere. The files
// have the picture in the place where an older reader looks for one.
import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem } from "../fs/seam.js";
import type { AObject, Library } from "../model/model.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { coverItemOf } from "../iiif/exhibits.js";
import { collectFiles } from "./snapshot.js";
import { loadPortableGallery } from "./portable.js";
import { publicLibrary } from "./public-library.js";
import { loadLibrary, publishLibrary } from "./site.js";
import { libraryToWorking, workingToLibrary } from "./working.js";

const object = (id: string, more: Partial<AObject> = {}): AObject => ({ id: asObjectId(id), source: `/assets/${id}.jpg`, label: id, width: 4, height: 4, ...more });
const library = (objects: AObject[], coverItem?: string, cover?: string): Library => ({
  id: asLibraryId("L"), title: "L",
  exhibits: [{ id: asExhibitId("a"), slug: "a", title: "A", objects, ...(coverItem ? { coverItem } : {}), ...(cover ? { cover } : {}) }],
});
async function publish(lib: Library, visitors = true): Promise<Filesystem> {
  const fs = new MemoryFilesystem(), shown = visitors ? publicLibrary(lib, () => []).library : lib;
  await publishLibrary(fs, shown, () => [], { baseUrl: "https://site.example/", getAsset: async (_slug, name) => new Blob([`full ${name}`]), getThumbnail: async () => null });
  return fs;
}
const textIn = async (fs: Filesystem, ...path: string[]) => {
  let dir = await fs.root();
  for (const name of path.slice(0, -1)) dir = await dir.getDirectory(name);
  return (await (await dir.getFile(path.at(-1)!)).getFile()).text();
};
const json = async (fs: Filesystem, ...path: string[]) => JSON.parse(await textIn(fs, ...path));
const cardCover = async (fs: Filesystem) => (await json(fs, "exhibits.json")).exhibits[0].cover;
const [ONE, TWO, THREE] = [object("one"), object("two"), object("three")];
const URL_OF = "https://img.example/chosen.jpg";

describe("the item that the author chose as the cover", () => {
  it("is on the card, on both text pages, and in the IIIF files", async () => {
    const site = await publish(library([ONE, TWO, THREE], "two"));
    expect(await cardCover(site)).toBe("a/assets/two.jpg");
    expect(await textIn(site, "index.html")).toContain('<img src="a/assets/two.jpg"');
    expect(await textIn(site, "a", "index.html")).toContain('<img class="first" src="../a/assets/two.jpg"');
    const thumbnail = [{ id: "https://site.example/a/assets/two.jpg", type: "Image" }];
    expect((await json(site, "a", "manifest.json")).thumbnail).toEqual(thumbnail);
    expect((await json(site, "collection.json")).items[0].thumbnail).toEqual(thumbnail);
  });

  it("comes back with the library, also through Studio's store", async () => {
    const { library: opened } = await loadLibrary(await publish(library([ONE, TWO], "two")));
    expect(opened.exhibits[0]).toMatchObject({ coverItem: "two" });
    expect(opened.exhibits[0]).not.toHaveProperty("cover");
    expect(workingToLibrary(libraryToWorking(opened)).exhibits[0]).toMatchObject({ coverItem: "two" });
  });

  it("goes before a cover by address, which stands when the item is gone", async () => {
    expect(await cardCover(await publish(library([ONE, TWO], "two", URL_OF)))).toBe("a/assets/two.jpg");
    expect(await cardCover(await publish(library([ONE], "two", URL_OF)))).toBe(URL_OF);
  });

  it("that is gone gives its place to the first item, and takes it again when it is back", async () => {
    expect(await cardCover(await publish(library([ONE, THREE], "two")))).toBe("a/assets/one.jpg");
    expect(await cardCover(await publish(library([ONE, THREE, TWO], "two")))).toBe("a/assets/two.jpg");
  });

  it("can be a film with a picture, or a map; a sound has no picture to show", () => {
    const film = object("film", { mediaType: "video", source: "/assets/film.mp4" }), poster = { ...film, thumbnail: "/assets-thumb/film.mp4.jpg" };
    const map = object("map", { source: "https://t.example/{z}/{x}/{y}.png", tileSource: { kind: "xyz", template: "https://t.example/{z}/{x}/{y}.png", maxZoom: 3 } });
    const shown = (o: AObject) => coverItemOf({ objects: [ONE, o], coverItem: o.id })!.id;
    expect([poster, map].map(shown)).toEqual(["film", "map"]);
    expect([film, object("song", { mediaType: "sound" })].map(shown)).toEqual(["one", "one"]);
  });
});

describe("a cover that is hidden from visitors", () => {
  const hidden = { ...TWO, id: asObjectId("SECRET"), source: "/assets/SECRET.jpg", label: "SECRET", hidden: true as const };

  it("is in no file of a public copy, and the first item that visitors see has its place", async () => {
    const site = await publish(library([{ ...hidden, id: asObjectId("SECRET-0") }, hidden, ONE], "SECRET"));
    expect(await cardCover(site)).toBe("a/assets/one.jpg");
    for await (const { path, bytes } of filesOf(site)) expect(`${path} ${bytes}`).not.toContain("SECRET");
  });

  it("is still chosen in the author's own copy, which shows another one", async () => {
    const save = await publish(library([hidden, ONE], "SECRET"), false);
    expect(await cardCover(save)).toBe("a/assets/one.jpg");
    expect((await json(save, "a", "manifest.json")).thumbnail).toBeUndefined();
    expect((await loadPortableGallery(save)).exhibits[0]!.cover).toBe("a/assets/one.jpg");
    const { library: opened } = await loadLibrary(save);
    expect(opened.exhibits[0]).toMatchObject({ coverItem: "SECRET" });
    expect(opened.exhibits[0]).not.toHaveProperty("cover");
  });
});

async function* filesOf(site: Filesystem) {
  for (const [path, content] of Object.entries(await collectFiles(await site.root()))) yield { path, bytes: "text" in content ? content.text : new TextDecoder().decode(content.bytes) };
}
