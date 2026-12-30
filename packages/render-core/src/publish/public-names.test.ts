// A photo that came in as "Visit to the clinic.tif" says so in its stored name, whatever title the author gives it later.
// ADR-0034: no copy for others has that name. Each test looks through every folder, file and text.
import { beforeEach, describe, expect, it } from "vitest";
import { publishLibrary, loadLibrary, type PublishOptions } from "./site.js";
import { publicNames } from "./public-names.js";
import { writeBag } from "./bag.js";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AObject, Exhibit, Library } from "../model/model.js";

const NAME = /clinic/i;
const item = (id: string, file: string, more: Partial<AObject> = {}): AObject => ({ id: asObjectId(id), label: `Item ${id}`, source: `/assets/${file}`, thumbnail: `/assets-thumb/${file}`, width: 800, height: 600, ...more });
let objects: AObject[];
beforeEach(() => {
  objects = [
    item("o1", "o1-Visit_to_the_clinic.webp", { fileName: "Visit to the clinic.tif" }),
    item("o2", "o2-0a1b2c3d.Clinic_door.jpg", { originalName: "o2-Clinic_door.JPG", turned: 1 }),
    item("o3", "o3-Clinic_talk.mp4", { mediaType: "video", format: "video/mp4" }),
    item("o4", "o4-scan.my_clinic", { format: "image/png" }),
    item("o5", "o1-Visit_to_the_clinic.webp"), // a copy of the first: one file for two items
  ];
});
// `Required`: this look finds only what the library has. The choice of a cover came later than these tests, no library here had
// one, and so nobody saw that `collection.json` told its name. A new field of an exhibit does not compile until it is here.
const exhibit = (id: string, coverItem: string, items: AObject[]) => ({
  id: asExhibitId(id), slug: id, title: "E", summary: "S", cover: "/assets-thumb/o1-Visit_to_the_clinic.webp", coverItem, unlisted: false, objects: items,
  sections: [{ id: "s", title: "One", objectId: coverItem, start: "xywh=pixel:1,1,9,9", prose: "Words" }], readings: [{ id: "r", name: "R", description: "D", prose: "P", colour: "#123456" }],
  layout: "grid", mode: "m", rights: "https://creativecommons.org/licenses/by/4.0/", requiredStatement: { label: "By", value: "Ada" }, metadata: [{ label: "Place", value: "Here" }],
}) satisfies Required<Exhibit>;
const library = (): Library => ({ id: asLibraryId("l"), title: "L", exhibits: [exhibit("ex", "o1", objects), exhibit("film", "f", [item("f", "f-Clinic_film.mp4", { mediaType: "video", format: "video/mp4" })])] });

let asked: string[] = [];
const file = (kind: string) => async (_: string, name: string) => { asked.push(name); return new Blob([`${kind} ${name.replace(/clinic/gi, "file")}`]); };
const FULL: PublishOptions = {
  baseUrl: "https://u.gh.io/lib/", publishedAt: "2026-12-28T00:00:00Z", fixity: true, notFoundPage: true, renderBody: (md) => md,
  getAsset: file("master"), getThumbnail: file("thumbnail"), getOriginal: file("original"),
  tileObject: async (_, name, __, o) => (o.mediaType === "video" ? null : { descriptor: { kind: "dzi", width: 800, height: 600, tileSize: 254, overlap: 1, format: "jpg", filesPath: `${name}_files` }, tiles: new Map([["0/0_0.jpg", new Blob(["tile"])]]) }),
};
const site = async (fs: Filesystem, opts: PublishOptions = FULL) => publishLibrary(fs, library(), () => [], { ...opts, presentOnly: true });
/** Every folder and file, with the text of the files. */
async function all(fs: Filesystem): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const walk = async (dir: FsDirectory, at: string): Promise<void> => {
    for await (const e of dir.entries()) {
      if (e.kind === "directory") { found.set(`${at}${e.name}/`, ""); await walk(await dir.getDirectory(e.name), `${at}${e.name}/`); }
      else found.set(at + e.name, new TextDecoder().decode(await (await dir.getFile(e.name)).readable()));
    }
  };
  await walk(await fs.root(), "");
  return found;
}
const named = async (fs: Filesystem) => [...await all(fs)].filter(([path, text]) => NAME.test(path) || NAME.test(text)).map(([path]) => path);
const inFolder = async (fs: Filesystem, folder: string) => [...(await all(fs)).keys()].filter((p) => p.startsWith(folder) && p !== folder).map((p) => p.slice(folder.length)).sort();
beforeEach(() => { asked = []; });

describe("the name of a file on the author's disk", () => {
  it("is in the author's own copy, so this look can find it", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library(), () => [], FULL);
    expect((await named(fs)).length).toBeGreaterThan(12);
  });

  it.each<[string, PublishOptions]>([
    ["with everything", FULL],
    ["without the picture files", { ...FULL, getAsset: undefined, getThumbnail: undefined, tileObject: undefined } as never],
    ["with pictures that cannot be read", { ...FULL, getAsset: async () => null }],
  ])("is nowhere in a site %s", async (_, opts) => {
    const fs = new MemoryFilesystem();
    await site(fs, opts);
    expect(await named(fs)).toEqual([]);
  });

  it("is nowhere in a deposit, which has the originals", async () => {
    const fs = new MemoryFilesystem();
    await writeBag(fs, library(), () => [], FULL, { baggingDate: "2026-12-28" });
    expect(await named(fs)).toEqual([]);
    expect(await inFolder(fs, "data/ex/assets-original/")).toEqual(["o2.jpg"]);
    expect((await all(fs)).get("data/ex/manifest.json")).toContain('"archie:originalName": "o2.jpg"');
  });
});

it("the cover that somebody chose has the name that its file has, in each list", async () => {
  const fs = new MemoryFilesystem();
  await site(fs);
  const files = await all(fs), at = (path: string) => JSON.parse(files.get(path)!);
  const covers = ["ex/assets-thumb/o1.webp", "film/assets-thumb/f.mp4.jpg"];
  expect([...files.keys()]).toEqual(expect.arrayContaining(covers));
  expect(at("exhibits.json").exhibits.map((e: { cover: string }) => e.cover)).toEqual(covers);
  expect(at("collection.json").items.map((e: { thumbnail: { id: string }[] }) => e.thumbnail[0]!.id)).toEqual(covers.map((path) => FULL.baseUrl + path));
});

describe("the public name", () => {
  it("is the id and an ending that Archie knows; one file has one name, and a turned picture another", async () => {
    const fs = new MemoryFilesystem();
    await site(fs);
    expect(await inFolder(fs, "ex/assets/")).toEqual(["o1.webp", "o2.r1.jpg", "o3.mp4", "o4.png"]);
    expect(await inFolder(fs, "ex/assets-thumb/")).toEqual(["o1.webp", "o2.r1.jpg", "o3.mp4.jpg", "o4.png"]);
    expect([...(await all(fs)).keys()].filter((p) => p.endsWith("_files/")).sort()).toEqual(["ex/o1.webp_files/", "ex/o2.r1.jpg_files/", "ex/o4.png_files/"]);
    expect(asked).toContain("o1-Visit_to_the_clinic.webp"); // the store is still asked by its own names
  });

  it("takes the ending of the file that went out, when it could not be converted", async () => {
    const fs = new MemoryFilesystem();
    objects = [objects[0]!];
    await site(fs, { ...FULL, getAsset: async (_, __, o) => ({ bytes: new Blob(["a"]), object: { ...o, source: "/assets/o1-Visit_to_the_clinic.tif" } }) });
    expect(await inFolder(fs, "ex/assets/")).toEqual(["o1.tif"]);
    expect(await named(fs)).toEqual([]);
  });

  it("reports a file that is missing by the name that the author has", async () => {
    const { missingAssets } = await site(new MemoryFilesystem(), { ...FULL, getAsset: async () => null });
    expect(missingAssets[0]!.name).toBe("o1-Visit_to_the_clinic.webp");
  });

  it("stays through a copy that is opened and given out again", async () => {
    const fs = new MemoryFilesystem(), again = new MemoryFilesystem();
    await site(fs);
    const { library: opened } = await loadLibrary(fs);
    const first = await inFolder(fs, "ex/assets/");
    expect(opened.exhibits[0]!.objects.map((o) => o.source)).toEqual(["o1.webp", "o2.r1.jpg", "o3.mp4", "o4.png", "o1.webp"].map((n) => `/assets/${n}`));
    expect(opened.exhibits[0]!.objects.every((o) => o.thumbnail)).toBe(true);
    await publishLibrary(again, opened, () => [], { ...FULL, presentOnly: true });
    expect(await inFolder(again, "ex/assets/")).toEqual(first.map((n) => n.replace(".r1", "")));
  });
});

describe("a site from before, with the old names, that is published again", () => {
  const old = async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library(), () => [], FULL); // a site had the stored names, as the author's own copy still has
    return fs;
  };
  it("loses the files with the old names", async () => {
    const fs = await old();
    await site(fs);
    expect(await named(fs)).toEqual([]);
    expect(await inFolder(fs, "ex/assets/")).toEqual(["o1.webp", "o2.r1.jpg", "o3.mp4", "o4.png"]);
  });
  it("keeps one that the person changed, and names it", async () => {
    const fs = await old(), path = "ex/assets/o3-Clinic_talk.mp4";
    const out = await (await (await (await (await fs.root()).getDirectory("ex")).getDirectory("assets")).getFile("o3-Clinic_talk.mp4")).writable();
    await out.write("cut by the author"); await out.close();
    expect((await site(fs)).unproven).toEqual([path]);
    expect((await named(fs)).filter((p) => p.startsWith("ex/"))).toEqual([path]);
  });
  it("keeps the picture that this browser cannot read now: it can be the only copy", async () => {
    const fs = await old();
    await site(fs, { ...FULL, getAsset: async (slug, name, o) => (o.id === "o3" ? null : FULL.getAsset!(slug, name, o)) });
    expect(await inFolder(fs, "ex/assets/")).toContain("o3-Clinic_talk.mp4");
  });
});

it("another file for an item has another address, which says nothing about the first one", () => {
  const first = item("o1", "o1-Visit_to_the_clinic.webp"), next = item("o1", "o1-3fa9c1d2.Scan.webp", { replaced: "3fa9c1d2" });
  expect([first, next, { ...next, turned: 1 as const }].map((o) => publicNames([o]).asset(o))).toEqual(["o1.webp", "o1.3fa9c1d2.webp", "o1.3fa9c1d2.r1.webp"]);
});

it("a folder that had the first file of an item has only the new one after the next publish, tiles too", async () => {
  const fs = new MemoryFilesystem();
  await site(fs);
  expect(await inFolder(fs, "ex/assets/")).toContain("o3.mp4");
  const was = [...(await all(fs)).keys()].filter((p) => /\bo[13]\./.test(p));
  expect(was.length).toBeGreaterThan(3);
  objects = objects.map((o) => (/^o[135]$/.test(o.id) ? { ...o, source: `/assets/${o.id === "o3" ? "o3" : "o1"}-3fa9c1d2.Clinic.${o.id === "o3" ? "mp4" : "webp"}`, thumbnail: "/assets-thumb/o1-3fa9c1d2.Clinic.webp", replaced: "3fa9c1d2" } : o));
  expect((await site(fs)).unproven).toEqual([]);
  const fresh = new MemoryFilesystem();
  await site(fresh);
  const files = [...(await all(fs)).keys()];
  expect(files).toEqual(expect.arrayContaining(["ex/assets/o1.3fa9c1d2.webp", "ex/assets/o3.3fa9c1d2.mp4"]));
  expect(files.filter((p) => was.includes(p))).toEqual([]);
  expect(await all(fs)).toEqual(await all(fresh));
});
