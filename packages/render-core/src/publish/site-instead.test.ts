// `getAsset` may answer "publish this object as follows instead", because only the read finds out whether a
// photo could be converted. Every projection of the tree must then describe the object that was written.
import { expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { AObject, Library } from "../model/model.js";
import { appendNew } from "../spine/log.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";

const planned: AObject = { id: asObjectId("o1"), source: "/assets/plate.webp", label: "Plate", format: "image/webp", width: 2400, height: 1800, thumbnail: "/assets-thumb/plate.webp" };
const stored: AObject = { ...planned, source: "/assets/plate.jpg", format: "image/jpeg", width: 4000, height: 3000, thumbnail: "/assets-thumb/plate.jpg" };
const other: AObject = { id: asObjectId("o2"), source: "/assets/good.webp", label: "Good", format: "image/webp", width: 2400, height: 1800 };
const library: Library = {
  id: asLibraryId("l"), title: "L",
  exhibits: [{ id: asExhibitId("ex"), slug: "ex", title: "E", objects: [planned, other], sections: [{ id: "s1", title: "One", objectId: "o1", start: "xywh=pixel:1000,1000,500,500" }] }],
};
const note = appendNew([], { target: { type: "SpecificResource", source: "ex/canvas/o1", selector: { type: "FragmentSelector", value: "xywh=pixel:1000,1000,500,500" } }, lastEditor: asClientId("a"), modifiedAt: "t", now: 1 }).log;

async function tree(opts: PublishOptions): Promise<Record<string, string>> {
  const fs = new MemoryFilesystem();
  const { danglingRefs } = await publishLibrary(fs, library, () => note, { baseUrl: "https://x.org/", ...opts });
  expect(danglingRefs).toEqual([]);
  return Object.fromEntries(Object.entries(await collectFiles(await fs.root())).map(([path, c]) => [path, "text" in c ? c.text : Buffer.from(c.base64, "base64").toString()]));
}

it("describes the object that getAsset gives instead, everywhere", async () => {
  let failed = false;
  const asked: string[] = [];
  const files = await tree({
    getAsset: async (_slug, name, obj) => {
      if (obj.id !== "o1") return new Blob([name]);
      failed = true;
      return { bytes: new Blob(["ORIGINAL"]), object: stored };
    },
    getThumbnail: async (_slug, name) => { asked.push(`thumb ${name}`); return new Blob([`T:${name}`]); },
    tileObject: async (_slug, name, _bytes, o) => { asked.push(`tile ${name} ${o.width}`); return null; },
    // Asked after the bytes of the exhibit, so a caller can answer for what it really wrote.
    scaleSelectors: () => (failed ? null : { sx: 0.6, sy: 0.6 }),
  });
  expect(asked.sort()).toEqual(["thumb plate.jpg", "tile good.webp 2400", "tile plate.jpg 4000"]);
  expect(files["ex/assets/plate.jpg"]).toBe("ORIGINAL");
  expect(Object.values(files).join("\n")).not.toContain("plate.webp");
  expect(Object.keys(files)).not.toContain("ex/assets/plate.webp");

  const canvas = JSON.parse(files["ex/manifest.json"]!).items[0];
  expect([canvas.width, canvas.height]).toEqual([4000, 3000]);
  expect(canvas.items[0].items[0].body).toMatchObject({ id: "https://x.org/ex/assets/plate.jpg", format: "image/jpeg" });
  expect(files["ex/canvas/o1/annotations.json"]).toContain("xywh=pixel:1000,1000,500,500");
  expect(files["ex/manifest.json"]).toContain("xywh=pixel:1000,1000,500,500");
  expect(JSON.parse(files["exhibits.json"]!).exhibits[0].cover).toBe("ex/assets-thumb/plate.jpg");
  expect(JSON.parse(files["images.json"]!).images[0]).toMatchObject({ width: 4000, height: 3000, thumbnail: "https://x.org/ex/assets-thumb/plate.jpg" });
});

it("gives a copy with another photo in it another generation, so a reader's cache lets go of the old one", async () => {
  const generation = async (getAsset: PublishOptions["getAsset"]) => JSON.parse((await tree({ getAsset: getAsset! }))["archie.json"]!).generation;
  const converted = await generation(async (_s, name) => new Blob([name]));
  expect(await generation(async (_s, name) => new Blob([name]))).toBe(converted);
  // The size is the same, so only the name and the type say that it is another file.
  expect(await generation(async (_s, name, o) => (o.id === "o1" ? { bytes: new Blob(["O"]), object: { ...stored, width: 2400, height: 1800 } } : new Blob([name])))).not.toBe(converted);
});
