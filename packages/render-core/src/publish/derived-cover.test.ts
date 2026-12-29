// The cover that Archie made from the first image is not one that the author chose: a library that comes back from a
// published copy makes it again from the image that is first then.
import { describe, expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem } from "../fs/seam.js";
import type { AObject, Library } from "../model/model.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { loadLibrary, publishLibrary } from "./site.js";
import { libraryToWorking, workingToLibrary } from "./working.js";

const object = (id: string, source: string, more: Partial<AObject> = {}): AObject => ({ id: asObjectId(id), source, label: id, width: 4, height: 4, ...more });
const library = (objects: AObject[], cover?: string): Library => ({
  id: asLibraryId("L"), title: "L",
  exhibits: [{ id: asExhibitId("a"), slug: "a", title: "A", objects, ...(cover ? { cover } : {}) }],
});
async function publish(lib: Library, baseUrl = "https://old.example/"): Promise<Filesystem> {
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, lib, () => [], { baseUrl, getAsset: async (_slug, name) => new Blob([`full ${name}`]), getThumbnail: async () => null });
  return fs;
}
const json = async (fs: Filesystem, name: string) => JSON.parse(await (await (await (await fs.root()).getFile(name)).getFile()).text());
const coverIn = async (fs: Filesystem): Promise<string | undefined> => (await json(fs, "exhibits.json")).exhibits[0].cover;
/** Open a copy as Studio does, change its objects, and publish it at another address. */
async function publishAgain(site: Filesystem, change: (objects: AObject[]) => AObject[] = (o) => o): Promise<Filesystem> {
  const { library: opened } = await loadLibrary(site);
  const back = workingToLibrary(libraryToWorking(opened));
  return publish({ ...back, exhibits: back.exhibits.map((e) => ({ ...e, objects: change(e.objects) })) }, "https://new.example/");
}

const IIIF = object("o1", "https://iiif.example/f1"), PHOTO = object("o2", "https://img.example/two.jpg"), OWN = object("o3", "/assets/three.jpg");
const OF_IIIF = "https://iiif.example/f1/full/480,/0/default.jpg";

describe("a cover that Archie made from the first image", () => {
  it.each([["a IIIF image", IIIF, OF_IIIF], ["a linked image", PHOTO, PHOTO.source], ["a file of the library", OWN, "a/assets/three.jpg"]])("of %s is not in the opened library", async (_what, first, cover) => {
    const site = await publish(library([first]));
    expect(await coverIn(site)).toBe(cover);
    expect((await loadLibrary(site)).library.exhibits[0]).not.toHaveProperty("cover");
    expect(await coverIn(await publishAgain(site))).toBe(cover);
  });

  it.each<[string, (o: AObject[]) => AObject[], string]>([
    ["removed", (o) => o.slice(1), PHOTO.source],
    ["moved to the end", (o) => [...o.slice(1), o[0]!], PHOTO.source],
    ["replaced by one of another name", (o) => [{ ...o[0]!, source: "/assets/one.webp" }, ...o.slice(1)], "a/assets/one.webp"],
  ])("follows the images when the first one is %s", async (_what, change, cover) => {
    for (const first of [IIIF, OWN]) {
      const again = await publishAgain(await publish(library([first, PHOTO])), change);
      expect(await coverIn(again)).toBe(cover);
    }
  });

  it("gives collection.json the same items before and after the library is opened", async () => {
    const thumbs = async (fs: Filesystem) => (await json(fs, "collection.json")).items.map((i: { thumbnail?: unknown }) => i.thumbnail);
    const site = await publish(library([IIIF]));
    expect(await thumbs(await publishAgain(site))).toEqual(await thumbs(site));
  });

  it("is not kept from a copy of an older Archie, whose cover names a file that is gone", async () => {
    const site = await publish(library([OWN]));
    const list = await json(site, "exhibits.json");
    list.exhibits[0].cover = "a/assets-thumb/before.png";
    const file = await (await (await site.root()).getFile("exhibits.json")).writable();
    await file.write(JSON.stringify(list));
    await file.close();
    expect((await loadLibrary(site)).library.exhibits[0]).not.toHaveProperty("cover");
  });

  it("does not come from the store of a library that was opened before this was repaired", async () => {
    const stored = library([OWN], "a/assets/before.png");
    expect(await coverIn(await publish(workingToLibrary(libraryToWorking(stored))))).toBe("a/assets/three.jpg");
  });
});

describe("a cover that the author chose", () => {
  it.each(["https://img.example/chosen.jpg", PHOTO.source, "https://iiif.example/f1/full/400,/0/default.jpg"])("stays when the library is opened and its first image is removed: %s", async (cover) => {
    const site = await publish(library([IIIF, PHOTO, OWN], cover));
    expect((await loadLibrary(site)).library.exhibits[0]!.cover).toBe(cover);
    const again = await publishAgain(site, (o) => o.slice(1));
    expect(await coverIn(again)).toBe(cover);
    expect((await json(again, "collection.json")).items[0].thumbnail).toEqual([{ id: cover, type: "Image" }]);
  });

  // Nothing in a published copy tells the two apart. The visitor sees the same picture, until the first image changes.
  it("and that is the first image follows the images from then on", async () => {
    const site = await publish(library([PHOTO, IIIF], PHOTO.source));
    expect(await coverIn(await publishAgain(site))).toBe(PHOTO.source);
    expect(await coverIn(await publishAgain(site, (o) => o.slice(1)))).toBe(OF_IIIF);
  });
});
