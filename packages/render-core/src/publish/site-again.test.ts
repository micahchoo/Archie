// A website that is written again into its folder (ADR-0028): the folder is online, so nothing of the last publish
// stays that the new one does not have. Everything that Archie did not make stays, and nothing goes before the new site is there.
import { beforeEach, describe, expect, it } from "vitest";
import { publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { seedWritableFs } from "../fs/conformance.js";
import { readText } from "../fs/test-read.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AObject, Library } from "../model/model.js";

const BASE = "https://u.gh.io/lib/";
const item = (id: string, name: string, extra: Partial<AObject> = {}): AObject =>
  ({ id: asObjectId(id), source: `/assets/${name}`, thumbnail: `/assets-thumb/${name}`, label: id, width: 6000, height: 4000, ...extra });
const photo = item("o1", "plate.jpg", { originalName: "plate.tif" }), film = item("o2", "film.mov", { mediaType: "video", duration: 5 });
const lib = (objects: AObject[], extra: Partial<Library> = {}): Library =>
  ({ id: asLibraryId("lib"), title: "Lib", exhibits: [{ id: asExhibitId("ex"), slug: "a", title: "A", objects }], ...extra });

const tiles = (ext: string, levels: number) => ({
  tiles: new Map(Array.from({ length: levels }, (_, l) => [`${l}/0_0.${ext}`, new Blob([ext])] as const)),
  descriptor: { kind: "dzi" as const, width: 6000, height: 4000, tileSize: 512, overlap: 1, format: ext },
});
const site: PublishOptions = { baseUrl: BASE, presentOnly: true, notFoundPage: true, getThumbnail: async () => new Blob(["t"]) };
const full: PublishOptions = { ...site, getAsset: async (_, name) => new Blob([`full ${name}`]), getOriginal: async () => new Blob(["tif"]), tileObject: (async (_: string, name: string) => (name.endsWith(".jpg") ? tiles("jpeg", 3) : null)) as never };
const { presentOnly: _, ...whole } = full; // as an older Archie wrote a website
/** The smaller quality gives each file another name, as Studio does. */
const web: PublishOptions = { ...site, getAsset: async (_, name, o) => {
  const small = name.replace(/\.\w+$/, name.endsWith(".mov") ? ".mp4" : ".webp");
  return { bytes: new Blob([`web ${small}`]), object: { ...o!, source: `/assets/${small}` } };
} };

let fs: Filesystem;
beforeEach(() => { fs = new MemoryFilesystem(); });
const publish = (library: Library, opts: PublishOptions, to = fs) => publishLibrary(to, library, () => [], opts);
const paths = async (of = fs) => Object.keys(await collectFiles(await of.root())).sort();
const fresh = async (library: Library, opts: PublishOptions) => { const f = new MemoryFilesystem(); await publish(library, opts, f); return f; };

describe("a website that is written again", () => {
  it.each([["smaller", full, web], ["full", web, full]] as const)("has only the files of the new quality: %s", async (_, first, second) => {
    await publish(lib([photo, film]), first);
    await publish(lib([photo, film]), second);
    expect(await collectFiles(await fs.root())).toEqual(await collectFiles(await (await fresh(lib([photo, film]), second)).root()));
  });

  it("has no file of an item that went, also when the names in between were others", async () => {
    await publish(lib([photo, film]), full);
    await publish(lib([photo, film]), web);
    await publish(lib([film]), web);
    expect(await paths()).toEqual(await paths(await fresh(lib([film]), web)));
  });

  it("has only the tiles of the last write in a pyramid that it writes again", async () => {
    await publish(lib([photo]), full);
    await publish(lib([photo]), { ...full, tileObject: (async () => tiles("webp", 2)) as never });
    expect((await paths()).filter((p) => p.includes("_files/"))).toEqual(["a/plate.jpg_files/0/0_0.webp", "a/plate.jpg_files/1/0_0.webp"]);
  });

  it("clears the folder that an older Archie wrote, with its history", async () => {
    await publish(lib([photo, film]), whole);
    await publish(lib([film]), web);
    expect(await paths()).toEqual(await paths(await fresh(lib([film]), web)));
  });

  it("keeps the person's own files, also in the exhibit's folder", async () => {
    const mine = {
      "a/letter.txt": "MINE", "a/Letter_files/logo.png": "MINE", "a/Letter_files/1/2.png": "MINE", "a/scans/plate.jpg": "MINE",
      "a/assets/more/plate.tif": "MINE", "letter.txt": "MINE", "b/assets/x.jpg": "MINE", "CITATION.cff": "cff-version: 1.2.0\ntitle: MINE\n",
      "404.html": "<p>MINE</p>", "manifest-sha256.txt": `${"0".repeat(64)}  data/MINE.txt\n`,
    };
    await publish(lib([photo]), full);
    await seedWritableFs(fs, mine);
    await publish(lib([film], { metadata: [{ label: "Creator", value: "Ada Lovelace" }] } as never), web);
    for (const path of Object.keys(mine)) expect(await readText(fs, path.split("/")), path).toContain("MINE");
  });

  it("leaves everything in a folder that was the person's own before the first write", async () => {
    await seedWritableFs(fs, { "a/assets/holiday.jpg": "MINE" });
    await publish(lib([film]), web);
    expect(await readText(fs, ["a", "assets", "holiday.jpg"])).toBe("MINE");
  });

  it("keeps the files of an item that is there but cannot be read now", async () => {
    await publish(lib([photo, film]), full);
    const { missingAssets } = await publish(lib([photo]), { ...web, getAsset: async () => null });
    expect(missingAssets).toHaveLength(1);
    const left = await paths();
    expect(left).toEqual(expect.arrayContaining(["a/assets/plate.jpg", "a/plate.jpg_files/0/0_0.jpeg"]));
    expect(left.filter((p) => p.includes("film"))).toEqual([]);
  });

  it("takes nothing away when the write stops half-way", async () => {
    const readings = [{ id: "r1", name: "One" }];
    const first = lib([photo, film]);
    first.exhibits[0]!.readings = readings;
    first.exhibits[0]!.sections = [{ id: "s1", title: "S", objectId: "o1" }];
    await publish(first, whole);
    const before = await paths();
    // The disk is full when the reader's page is written, after every exhibit.
    const root = await fs.root();
    const full2 = { root: async () => ({
      getFile: async (name, o) => { if (name === "sitemap.xml") throw new Error("ENOSPC"); return root.getFile(name, o); },
      getDirectory: (name, o) => root.getDirectory(name, o), remove: (name) => root.remove(name), entries: () => root.entries(),
    } satisfies FsDirectory) } as Filesystem;
    await expect(publish(lib([film]), web, full2)).rejects.toThrow("ENOSPC");
    expect(await paths()).toEqual(expect.arrayContaining(before));
  });

  it("does not take a new file for an old one on a disk that ignores capitals", async () => {
    // Such a disk keeps the first spelling of a name: the new `plate.jpg` is in the file `Plate.JPG`.
    await publish(lib([item("o1", "Plate.JPG")]), full);
    const fold = (d: FsDirectory): FsDirectory => {
      const real = async (name: string) => { for await (const e of d.entries()) if (e.name.toLowerCase() === name.toLowerCase()) return e.name; return name; };
      return { getFile: async (n, o) => d.getFile(await real(n), o), getDirectory: async (n, o) => fold(await d.getDirectory(await real(n), o)), remove: async (n) => d.remove(await real(n)), entries: () => d.entries() };
    };
    await publish(lib([item("o1", "plate.jpg")]), full, { root: async () => fold(await fs.root()) });
    expect(await paths()).toContain("a/assets/Plate.JPG");
  });
});

describe("a file at the top that only some libraries have", () => {
  const creator = { metadata: [{ label: "Creator", value: "Ada Lovelace" }] } as never;
  const noCitation = async () => expect(await paths()).not.toContain("CITATION.cff");

  it.each([["a website", site], ["a save", { baseUrl: BASE }]])("CITATION.cff goes with the creator: %s", async (_, opts) => {
    await publish(lib([film], creator), opts);
    expect(await readText(fs, ["CITATION.cff"])).toContain("Lovelace");
    await publish(lib([film]), opts);
    await noCitation();
  });

  it("CITATION.cff from before Archie put its mark in goes as well, but not one that the person added to", async () => {
    await publish(lib([film], creator), site);
    const old = (await readText(fs, ["CITATION.cff"])).replace(/^#.*\n/, "");
    expect(old.startsWith("cff-version")).toBe(true);
    await seedWritableFs(fs, { "CITATION.cff": `${old}abstract: "MINE"\n` });
    await publish(lib([film]), site);
    expect(await readText(fs, ["CITATION.cff"])).toContain("MINE");
    await seedWritableFs(fs, { "CITATION.cff": old });
    await (await fs.root()).remove("archie-files.json"); // that Archie made no list
    await publish(lib([film]), site);
    await noCitation();
  });

  it("the page for a wrong address and the list of checksums go when the new write has none", async () => {
    await publish(lib([film]), { ...site, fixity: true });
    await publish(lib([film]), { baseUrl: BASE, presentOnly: true });
    expect((await paths()).filter((p) => /^(404|manifest)/.test(p))).toEqual([]);
  });
});
