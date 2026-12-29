// What each kind of copy holds of a large photo.
//
// Tiles are asked for by address. A website answers; a zip, a preview and a single file do not, so a large
// photo that is only reachable through tiles does not show there. These tests pin which copies carry tiles,
// one call site each. Only the browser's own steps (stored bytes, decode, slice, pickers) are stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, collectFiles, loadLibrary, openArchieLibrary, asLibraryId, asExhibitId, asObjectId,
  type FileContent, type Filesystem, type Library,
} from "@render/core";

const h = vi.hoisted(() => ({
  zip: null as Filesystem | null,
  bag: null as Filesystem | null,
  single: null as Uint8Array | null,
  stored: 5,
  reads: 0,
  photo: new Blob(["photo"], { type: "image/jpeg" }),
  baked: null as Blob | null,
  picked: null as MemoryFilesystem | null,
  pushed: null as Record<string, FileContent> | null,
}));

vi.mock("@render/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@render/core")>()),
  publishToGitHub: async (files: Record<string, FileContent>) => {
    h.pushed = files;
    return { commitUrl: "https://github.com/o/r/commit/dead", pagesUrl: "https://o.github.io/r/", pagesEnabled: true };
  },
}));
vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  assetSize: async () => h.stored,
  readAssetBlob: async () => { h.reads++; return h.photo; },
  readThumbBytes: async () => null,
}));
vi.mock("./bake-async.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bake-async.js")>()),
  bakeDisplayMasterAsync: async () => { if (!h.baked) throw new Error("no memory"); return { blob: h.baked, width: 2400, height: 1600 }; },
}));
vi.mock("./dzi-slice-pool.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./dzi-slice-pool.js")>()),
  sliceToDziAuto: async (_blob: Blob, width: number, height: number, filesPath: string) => ({
    descriptor: { kind: "dzi", width, height, tileSize: 254, overlap: 1, format: "image/jpeg", filesPath },
    tiles: new Map([["0/0_0.jpg", new Blob(["tile"])]]),
  }),
}));
vi.mock("./binding.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: Filesystem, name: string) => { h.zip = fs; return { name }; },
  saveBagZip: async (bytes: Uint8Array, name: string) => { h.bag = ZipFilesystem.fromZip(bytes); return name; },
  downloadHtml: () => {},
}));
vi.mock("./single-file-export.js", () => ({
  buildSingleFileHtml: ({ libraryBytes }: { libraryBytes: Uint8Array }) => { h.single = libraryBytes; return ""; },
}));
vi.mock("./folder-backend.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./folder-backend.js")>()),
  pickFolderBinding: async () => ({ fs: (h.picked = new MemoryFilesystem()), name: "site" }),
}));

import { createPublishFlows } from "./publish-flows.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";

const library: Library = {
  id: asLibraryId("lib"), title: "L",
  exhibits: [{ id: asExhibitId("ex"), slug: "ex", title: "E", objects: [{ id: asObjectId("o1"), source: "/assets/big.jpg", label: "Big", width: 6000, height: 4000 }] }],
};
type Flows = ReturnType<typeof createPublishFlows>;
const flowsFor = (lib: Library): Flows => {
  const flows = createPublishFlows(publishDeps(() => lib));
  flows.setTier("archival");
  return flows;
};
const filesOf = async (fs: Filesystem | null) => Object.keys(await collectFiles(await fs!.root()));

/** What a copy holds of the photo: its own file always, its tiles only where they can load. A copy for others names both by
 *  the id of the item (ADR-0034). */
function partsOf(paths: string[]) {
  return { photo: paths.some((p) => /ex\/assets\/(?:big|o1)\.jpg$/.test(p)), tiles: paths.some((p) => /ex\/(?:big|o1)\.jpg_files\//.test(p)) };
}

beforeEach(() => {
  vi.stubGlobal("createImageBitmap", async () => ({ width: 6000, height: 4000, close() {} }));
});
afterEach(() => vi.unstubAllGlobals());

const WITHOUT: [string, (f: Flows) => Promise<string[]>][] = [
  ["the preview", async (f) => filesOf((await f.previewTree()).fs)],
  ["a shared .archie.zip", async (f) => { await f.download(); return filesOf(h.zip); }],
  ["a saved .archie.zip", async (f) => { await f.downloadProjectZip(); return filesOf(h.zip); }],
  ["the single .html", async (f) => { await f.exportSelfContained(); return filesOf(ZipFilesystem.fromZip(h.single!)); }],
];
const WITH: [string, (f: Flows) => Promise<string[]>][] = [
  ["the website folder", async (f) => { await f.localPublishFolder(); return filesOf(h.picked); }],
  ["the GitHub push", async (f) => { await f.publish({ owner: "o", repo: "r", branch: "gh-pages", token: "t" }); return Object.keys(h.pushed!); }],
  ["the desktop deploy", async (f) => filesOf(await f.projectSiteFs())],
  ["the bound folder", async (f) => { const fs = new MemoryFilesystem(); await f.writeToFolder(fs); return filesOf(fs); }],
  ["the deposit copy", async (f) => { await f.depositBag(); return filesOf(h.bag); }],
];

describe("a large photo at full quality", () => {
  it.each(WITHOUT)("%s holds the photo and no tiles", async (_name, write) => {
    expect(partsOf(await write(flowsFor(library)))).toEqual({ photo: true, tiles: false });
  });

  it.each(WITH)("%s holds the photo and its tiles", async (_name, write) => {
    expect(partsOf(await write(flowsFor(library)))).toEqual({ photo: true, tiles: true });
  });

  it("a website made from a zip that has no tiles gets them", async () => {
    await flowsFor(library).download();
    const reopened = (await loadLibrary(h.zip!)).library;
    await flowsFor(reopened).localPublishFolder();
    expect(partsOf(await filesOf(h.picked))).toEqual({ photo: true, tiles: true });
  });
});

// The two saves of the author's own copy are always at full quality, so nothing is converted there.
describe("a large photo that cannot be converted to Web quality", () => {
  const OWN = ["a saved .archie.zip", "the bound folder"];
  it.each([...WITHOUT.map((s) => [...s, false] as const), ...WITH.map((s) => [...s, true] as const)].filter(([name]) => !OWN.includes(name)))("%s holds the stored file", async (_name, write, tiles) => {
    const flows = flowsFor(library);
    flows.setTier("web");
    const paths = await write(flows);
    expect(partsOf(paths)).toEqual({ photo: true, tiles });
    expect(paths.filter((p) => p.includes(".webp"))).toEqual([]);
  });
});

describe("the limit of the single .html is for the size of that file, at the chosen quality", { timeout: 20_000 }, () => { // it packs up to 120 MB
  const MB = 1024 * 1024;
  /** What the store has for each object: `size` MB, and the same number is what the size of the file says. It packs to a
   *  small part, but not to under a hundredth: Archie stores such a file as it is. */
  const stores = (size: number, type = "image/jpeg") => {
    let seed = 1;
    const part = Uint8Array.from({ length: MB }, (_, i) => (i % 32 ? 0 : (seed = (seed * 48271) % 2147483647) & 255));
    h.stored = size * MB;
    h.photo = new Blob(Array<Uint8Array<ArrayBuffer>>(size).fill(part), { type });
  };
  const libraryOf = (...sources: string[]): Library => ({ ...library, exhibits: [{ ...library.exhibits[0]!, objects: sources.map((source, i) => ({ id: asObjectId(`o${i}`), source, label: "One", width: 6000, height: 4000, ...(source.endsWith(".wav") ? { mediaType: "sound" as const } : {}) })) }] });
  beforeEach(() => { h.single = null; h.reads = 0; });
  afterEach(() => { h.stored = 5; h.baked = null; h.photo = new Blob(["photo"], { type: "image/jpeg" }); });

  it.each([
    ["a recording that gets smaller in it", 60, "audio/wav", ["/assets/talk.wav"], "o0.wav"],
    ["one file that two objects show", 30, "image/jpeg", ["/assets/big.jpg", "/assets/big.jpg"], "o0.jpg"],
  ])("Full quality makes it when what is stored is over the limit and what goes out is not: %s", async (_what, size, type, sources, file) => {
    stores(size, type);
    expect(await flowsFor(libraryOf(...sources)).exportSelfContained()).toEqual({ ok: true });
    expect(h.single!.byteLength).toBeLessThan(50 * MB);
    expect(await filesOf(ZipFilesystem.fromZip(h.single!))).toContain(`ex/assets/${file}`); // as the page opens it
  });
  it("a silent recording is in it as it is, so that the page can open it", async () => {
    h.stored = MB;
    h.photo = new Blob([new Uint8Array(MB)], { type: "audio/wav" });
    expect(await flowsFor(libraryOf("/assets/talk.wav")).exportSelfContained()).toEqual({ ok: true });
    expect(await filesOf(await openArchieLibrary(h.single!))).toContain("ex/assets/o0.wav");
    expect(h.single!.byteLength).toBeGreaterThan(MB);
  });
  it("Full quality refuses with the size that goes out, and says a decimal when it is just over", async () => {
    stores(60);
    expect(await flowsFor(library).exportSelfContained()).toEqual({ ok: false, reason: "too-large", mb: 60, tier: "archival", web: { mb: 0.6, fits: true } });
    stores(50);
    expect(await flowsFor(library).exportSelfContained()).toEqual({ ok: false, reason: "too-large", mb: 50.1, tier: "archival", web: { mb: 0.6, fits: true } });
    expect(h.single).toBeNull();
  });
  it("the refusal of a whole library says at which quality one exhibit fits, without a file read", async () => {
    const [first] = libraryOf("/assets/a.jpg").exhibits;
    const many: Library = { ...library, exhibits: Array.from({ length: 30 }, (_, i) => ({ ...first!, id: asExhibitId(`e${i}`), slug: `s${i}`, title: `Box ${i}` })) };
    h.stored = 40 * MB;
    expect(await flowsFor(many).exportSelfContained()).toMatchObject({ ok: false, mb: 1200, tier: "archival", web: { fits: true }, oneFits: "archival" });
    h.stored = 60 * MB;
    expect(await flowsFor(many).exportSelfContained()).toMatchObject({ ok: false, mb: 1800, oneFits: "web" });
    h.stored = 120 * MB;
    const one = await flowsFor(many).exportSelfContained({ slugs: ["s1"] });
    expect(one).toMatchObject({ ok: false, ofExhibit: true });
    expect(one).not.toHaveProperty("oneFits");
    h.reads = 0;
    h.stored = 400 * MB;
    expect(await flowsFor({ ...many, exhibits: many.exhibits.map((e) => ({ ...e, objects: libraryOf("/assets/talk.wav").exhibits[0]!.objects })) }).exportSelfContained()).not.toHaveProperty("oneFits");
    expect(h.reads).toBe(0);
  });
  it("Full quality refuses a much larger library at once, and reads none of it", async () => {
    h.stored = 120 * MB;
    expect(await flowsFor(library).exportSelfContained()).toEqual({ ok: false, reason: "too-large", mb: 120, tier: "archival", web: { mb: 0.6, fits: true } });
    expect(await flowsFor(libraryOf("/assets/talk.wav")).exportSelfContained()).toEqual({ ok: false, reason: "too-large", mb: 120, tier: "archival", opened: true, web: { mb: 120, fits: false } });
    expect(h.reads).toBe(0);
  });
  it("large as stored and small at Web quality: Web makes it", async () => {
    h.stored = 500 * MB;
    h.baked = new Blob(["small"], { type: "image/webp" });
    const flows = flowsFor(library);
    flows.setTier("web");
    expect(await flows.exportSelfContained()).toEqual({ ok: true });
    expect(h.single).not.toBeNull();
  });
  it("too large at Web quality as well: refused, with the size that the file has", async () => {
    stores(51); // it cannot be converted
    const flows = flowsFor(library);
    flows.setTier("web");
    expect(await flows.exportSelfContained()).toMatchObject({ ok: false, mb: 51, tier: "web" });
    expect(h.single).toBeNull();
  });
  it("at Web quality, what cannot be small is refused before anything is converted", async () => {
    h.stored = 5 * MB;
    const flows = flowsFor(libraryOf(...Array.from({ length: 300 }, (_, i) => `/assets/${i}.jpg`)));
    flows.setTier("web");
    expect(await flows.exportSelfContained()).toEqual({ ok: false, reason: "too-large", mb: 162, tier: "web" }); // 300 × 2400 × 1600 px
    expect(h.reads).toBe(0);
  });
  it("Web quality leaves a recording and a drawing alone, so it refuses the size that they have when the file is open", async () => {
    for (const [source, type, reads] of [["/assets/talk.wav", "audio/wav", 0], ["/assets/plan.svg", "image/svg+xml", 1]] as const) {
      stores(120, type);
      h.reads = 0;
      const flows = flowsFor(libraryOf(source));
      flows.setTier("web");
      expect(await flows.exportSelfContained()).toEqual({ ok: false, reason: "too-large", mb: 120, tier: "web", opened: true });
      expect(h.reads).toBe(reads);
    }
  });
  it("linked images are not in the file, so they do not count", async () => {
    const flows = flowsFor(libraryOf("/assets/big.jpg", ...Array.from({ length: 400 }, (_, i) => `https://iiif.example/${i}`)));
    flows.setTier("web");
    await flows.probeLibrary();
    expect(await flows.exportSelfContained()).toEqual({ ok: true });
  });
});
