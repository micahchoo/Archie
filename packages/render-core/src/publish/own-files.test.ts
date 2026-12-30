// Archie deletes or replaces only a file that it can prove it made (ADR-0029). Each test puts a person's files into a
// tree that Archie wrote, writes again, and looks if each of them is there with its own bytes.
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadLibrary, publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { NodeFilesystem } from "../fs/node.js";
import { ZipStreamFilesystem } from "../fs/zip-stream.js";
import { seedWritableFs } from "../fs/conformance.js";
import { readText } from "../fs/test-read.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { appendDelete, appendNew } from "../spine/log.js";
import { appendNewSection, sectionKey, type SectionLog } from "../spine/structure.js";
import type { AnnotationLog } from "../wadm/types.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import { dziPyramid, dziTileSource, tilePath } from "../geometry/dzi.js";
import type { AObject, Exhibit, Library } from "../model/model.js";

const BASE = "https://u.gh.io/lib/", ONE = "01KX0000000000000000000001", TWO = "01KX0000000000000000000002";
const item = (id: string, name = `${id}-photo.jpg`): AObject => ({ id: asObjectId(id), source: `/assets/${name}`, thumbnail: `/assets-thumb/${name}`, originalName: "photo.tif", label: id, width: 6000, height: 4000 });
const exhibit = (slug: string, objects: AObject[], extra: Partial<Exhibit> = {}): Exhibit => ({ id: asExhibitId(`ex-${slug}`), slug, title: slug.toUpperCase(), objects, ...extra });
const lib = (...exhibits: Exhibit[]): Library => ({ id: asLibraryId("lib"), title: "Lib", exhibits });
/** The tiles of a small picture, with the names and the descriptor that Studio's slicer gives. */
const pyramid = (shape = dziPyramid(2, 1, 1, 0), format = "image/jpeg") => {
  const tiles = new Map<string, Blob>();
  for (const { level, cols, rows } of shape.levels) for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) tiles.set(tilePath(level, c, r, format), new Blob([`${level}/${c}_${r}`]));
  return { tiles, descriptor: dziTileSource(shape, format, "x_files") };
};
const media: PublishOptions = { baseUrl: BASE, getThumbnail: async () => new Blob(["t"]), getAsset: async (_, name) => new Blob([`full ${name}`]), getOriginal: async () => new Blob(["tif"]), tileObject: (async () => pyramid()) as never };
const site: PublishOptions = { ...media, presentOnly: true };
let log: AnnotationLog = appendNew([], { target: `${BASE}a/canvas/${ONE}`, body: { type: "TextualBody", value: "One", format: "text/plain" }, lastEditor: asClientId("me") }).log;
const note = log[0]!.logicalId;

const temporary: string[] = [];
afterAll(() => Promise.all(temporary.map((dir) => rm(dir, { recursive: true, force: true }))));
/** A disk that ignores capitals and keeps the first spelling, as those of Windows and macOS do. */
const ignoresCapitals = (fs: Filesystem): Filesystem => {
  const fold = (d: FsDirectory): FsDirectory => {
    const real = async (name: string) => { for await (const e of d.entries()) if (e.name.toLowerCase() === name.toLowerCase()) return e.name; return name; };
    return { getFile: async (n, o) => d.getFile(await real(n), o), getDirectory: async (n, o) => fold(await d.getDirectory(await real(n), o)), remove: async (n) => d.remove(await real(n)), entries: () => d.entries() };
  };
  return { root: async () => fold(await fs.root()) };
};
const disks: [string, () => Promise<Filesystem>][] = [
  ["memory", async () => new MemoryFilesystem()],
  ["memory that ignores capitals", async () => ignoresCapitals(new MemoryFilesystem())],
  ["a real disk", async () => { const dir = await mkdtemp(join(tmpdir(), "archie-own-")); temporary.push(dir); return new NodeFilesystem(dir); }],
];

const publish = (fs: Filesystem, library: Library, opts: PublishOptions) => publishLibrary(fs, library, (id) => (id === "ex-a" ? log : []), opts);
const files = async (fs: Filesystem) => collectFiles(await fs.root());
const paths = async (fs: Filesystem) => Object.keys(await files(fs)).sort();
const noList = async (fs: Filesystem) => (await fs.root()).remove("archie-files.json");
const list = async (fs: Filesystem) => JSON.parse(await readText(fs, ["archie-files.json"])) as { files: Record<string, number>; exhibits: string[]; tiles: Record<string, unknown> };

/** A person's file in each directory that Archie makes. */
const mine = Object.fromEntries([
  "a/assets/my-own.pdf", "a/assets-thumb/me.png", "a/assets-original/scan.tif", "a/canvas/plan.txt", `a/canvas/${ONE}/my.json`, "a/canvas/other/x.json",
  "a/annotations/notes.txt", "a/annotations/history/old.json", "a/annotations/readings/mine.json", "a/structure/plan.json", "a/structure/history/x.json",
  "a/page_files/a.jpg", "a/page_files/style.css", "a/scan_files/0/1_2.jpg", `a/${ONE}-photo.jpg_files/0/7_7.jpg`, `a/${ONE}-photo.jpg_files/notes.txt`, "a/letter.txt", "a/readings.json", "_viewer/my.js", "CNAME",
].map((path) => [path, `MINE ${path}`]));
const expectMine = async (fs: Filesystem, own: Record<string, string> = mine) => { for (const [path, text] of Object.entries(own)) expect(await readText(fs, path.split("/")).catch(() => "GONE"), path).toBe(text); };

describe.each(disks)("a person's own files, on %s", (_, disk) => {
  it.each([["with a list", false], ["from an Archie that made no list", true]])("stay when a website is written again and when its item goes: a tree %s", async (_, old) => {
    const fs = await disk();
    await publish(fs, lib(exhibit("a", [item(ONE), item(TWO)])), media);
    if (old) await noList(fs);
    const own = mine;
    await seedWritableFs(fs, own);
    const first = await publish(fs, lib(exhibit("a", [item(ONE), item(TWO)])), site);
    await expectMine(fs, own);
    expect(first.unproven).toEqual(expect.arrayContaining(["a/assets/my-own.pdf", "a/annotations/notes.txt", "a/scan_files/0/1_2.jpg", "a/readings.json"]));
    expect(first.unproven.filter((path) => !(path in own))).toEqual([]);
    expect(first.inTheWay).toEqual([]);
    await publish(fs, lib(exhibit("a", [item(TWO)])), site);
    await expectMine(fs, own);
    expect((await paths(fs)).filter((path) => path.includes(ONE) && !(path in own))).toEqual([]); // and what is Archie's is gone
    expect(Object.keys((await list(fs)).files).filter((path) => path in own)).toEqual([]);
  });

  it.each([["with a list", false], ["from an Archie that made no list", true]])("stay when an item and then the exhibit goes from a save: a tree %s", async (_, old) => {
    const fs = await disk();
    await publish(fs, lib(exhibit("a", [item(ONE), item(TWO)]), exhibit("b", [item(TWO)])), media);
    if (old) await noList(fs);
    const own = { ...mine, "a/assets/holiday.jpg": "MINE", "a/index.txt": "MINE" };
    await seedWritableFs(fs, own);
    await publish(fs, lib(exhibit("a", [item(TWO)]), exhibit("b", [item(TWO)])), { ...media, removedObjects: [{ slug: "a", objId: ONE, assetName: `${ONE}-photo.jpg` }] });
    await expectMine(fs, own);
    await publish(fs, lib(exhibit("b", [item(TWO)])), { ...media, removedExhibits: ["a"] });
    await expectMine(fs, own);
    expect((await paths(fs)).filter((path) => path.startsWith("a/") && !(path in own))).toEqual([]);
  });

  it("an exhibit does not take the folder that a person has under its address", async () => {
    const fs = await disk();
    const theirs = { "letters/index.html": "MINE", "letters/manifest.json": "{}", "letters/readings.json": "MINE", "letters/assets/pic.jpg": "MINE", "letters/annotations/notes.txt": "MINE" };
    for (const opts of [media, site]) {
      await publish(fs, lib(exhibit("a", [item(ONE)])), opts);
      await seedWritableFs(fs, theirs);
      const before = (await paths(fs)).filter((path) => path.startsWith("letters/"));
      for (let time = 0; time < 2; time++) {
        const { taken } = await publish(fs, lib(exhibit("a", [item(ONE)]), exhibit("letters", [item(TWO)])), opts);
        expect(taken).toEqual([{ slug: "letters", title: "LETTERS" }]);
        await expectMine(fs, theirs);
        expect((await paths(fs)).filter((path) => path.startsWith("letters/"))).toEqual(before);
        // The rest of the copy is whole, and does not promise a page that is not there.
        for (const name of ["exhibits.json", "collection.json", "sitemap.txt", "index.html"]) expect(await readText(fs, [name]), name).not.toContain("letters");
      }
      // Not in the library any more: nothing of theirs goes with it.
      await publish(fs, lib(exhibit("a", [item(ONE)])), { ...opts, removedExhibits: ["letters"], removedObjects: [{ slug: "letters", objId: TWO, assetName: "pic.jpg" }] });
      await expectMine(fs, theirs);
    }
  });

  it("an exhibit takes its folder when that is empty, or when the person moved their files away", async () => {
    const fs = await disk();
    await publish(fs, lib(exhibit("a", [])), media);
    await seedWritableFs(fs, { "letters/.DS_Store": "x", "letters/x/note.txt": "MINE" });
    expect((await publish(fs, lib(exhibit("a", []), exhibit("letters", [])), media)).taken).toHaveLength(1);
    await (await (await fs.root()).getDirectory("letters")).remove("x");
    expect((await publish(fs, lib(exhibit("a", []), exhibit("letters", [])), media)).taken).toEqual([]);
    expect(await paths(fs)).toContain("letters/manifest.json");
    // Also a plain file can have the address.
    await seedWritableFs(fs, { plan: "MINE" });
    expect((await publish(fs, lib(exhibit("a", []), exhibit("plan", [])), media)).taken).toEqual([{ slug: "plan", title: "PLAN" }]);
    await expectMine(fs, { plan: "MINE" });
  });

  it("an empty exhibit of ours is written again, and deleted", async () => {
    const fs = await disk();
    await publish(fs, lib(exhibit("a", [item(ONE)]), exhibit("empty", [])), media);
    await noList(fs);
    expect((await publish(fs, lib(exhibit("a", [item(ONE)]), exhibit("empty", [])), media)).taken).toEqual([]);
    await publish(fs, lib(exhibit("a", [item(ONE)])), { ...media, removedExhibits: ["empty"] });
    expect((await paths(fs)).filter((path) => path.startsWith("empty/"))).toEqual([]);
  });

  it("a file that a person put in the place of Archie's is replaced while Archie has one, and not deleted after", async () => {
    const fs = await disk();
    await publish(fs, lib(exhibit("a", [item(ONE), item(TWO)])), site);
    await seedWritableFs(fs, { "a/index.html": "MY PAGE", [`a/assets/${TWO}.jpg`]: "MY BETTER PICTURE" });
    const { unproven } = await publish(fs, lib(exhibit("a", [item(ONE)])), site);
    expect(await readText(fs, ["a", "index.html"])).toContain("Published with Archie"); // else it could show what they deleted here
    await expectMine(fs, { [`a/assets/${TWO}.jpg`]: "MY BETTER PICTURE" });
    expect(unproven).toEqual([`a/assets/${TWO}.jpg`]);
  });
});

describe("the list of Archie's own files", () => {
  it("has each file of the tree with its size, and the tiles in one line", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(exhibit("a", [item(ONE)])), { ...site, fixity: true });
    const { files: listed, tiles, exhibits } = await list(fs), all = await files(fs);
    // Those that come after it say themselves whose they are.
    expect(Object.keys(listed)).toEqual((await paths(fs)).filter((path) => !/_files\/|^archie(-files)?\.json$|^manifest-sha256/.test(path)));
    expect(listed["exhibits.json"]).toBe(new TextEncoder().encode((all["exhibits.json"] as { text: string }).text).length);
    expect(tiles).toEqual({ [`a/${ONE}.jpg_files/*.jpg`]: { 0: [0, 0], 1: [1, 0] } });
    expect(exhibits).toEqual(["a"]);
    const sums = await readText(fs, ["manifest-sha256.txt"]);
    expect(sums.match(/archie-files\.json/g)).toHaveLength(1);
    const now = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(await readText(fs, ["archie-files.json"]))));
    expect(sums).toContain(`${[...now].map((b) => b.toString(16).padStart(2, "0")).join("")}  archie-files.json`);
  });

  it("does not name what a website has no more", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(exhibit("a", [item(ONE), item(TWO, `${TWO}-SECRET.jpg`)]), exhibit("hush", [])), media);
    await (await fs.root()).remove("hush"); // the person did
    await publish(fs, lib(exhibit("a", [item(ONE)])), site);
    expect(await readText(fs, ["archie-files.json"])).not.toMatch(/SECRET|hush/);
  });

  it("is in a zip, once", async () => {
    const chunks: Uint8Array[] = [];
    const zip = new ZipStreamFilesystem({ write: (c) => { chunks.push(c.slice()); }, close: () => {} });
    await publish(zip, lib(exhibit("a", [item(ONE)])), site);
    await zip.finish();
    const text = Buffer.concat(chunks).toString("latin1");
    expect(text.split("archie-files.json").length - 1).toBe(3); // its header, its line in the table of contents, and archie.json
  });

  it("another program's file of that name stays", async () => {
    const fs = new MemoryFilesystem();
    await seedWritableFs(fs, { "archie-files.json": '{"mine":1}' });
    await publish(fs, lib(exhibit("a", [item(ONE)])), site);
    await expectMine(fs, { "archie-files.json": '{"mine":1}' });
  });

  it.each(disks)("a half list that a killed save left goes with its next try, and any other stays, on %s", async (_, disk) => {
    const fs = await disk(), save = (by?: string) => publish(fs, lib(exhibit("a", [item(ONE)])), { ...media, ...(by ? { savedBy: by } : {}) });
    await save("me");
    const first = await readText(fs, ["archie-files.json"]), second = (by: string) => JSON.stringify({ format: "archie-files", version: 1, by, exhibits: [], files: {}, tiles: {} }, null, 1);
    const ours = { "archie-files-new.json.tmp-649": second("me"), "archie-files-new.json.tmp-3": second("me").slice(0, 70) };
    const theirs = {
      "archie-files-new.json.tmp-1": second("them"), "archie-files-new.json.tmp-2": second("them").slice(0, 70), // another computer can be writing these now
      "archie-files-new.json.tmp-0": "", "archie-files-new.json.tmp-4": "\0\0", "archie-files.json.tmp-5": first.slice(0, 60), // they do not say whose they are
      "archie-files-new.json.tmp-7": '{"mine":1}', "archie-files-new.json.tmp-old": second("me"), "notes.json.tmp-1": second("me"), "a/archie-files-new.json.tmp-1": second("me"),
    };
    const before = await paths(fs);
    await seedWritableFs(fs, { ...ours, ...theirs });
    await save(); // it has no token, so none is its own
    await expectMine(fs, { ...ours, ...theirs });
    await save("me");
    expect(await paths(fs)).toEqual([...before, ...Object.keys(theirs)].sort());
    await expectMine(fs, theirs);
  });

  it("an older Archie that wrote the tree since makes it worth less, but nothing of ours stays", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(exhibit("a", [item(ONE)])), media);
    const old = await readText(fs, ["archie-files.json"]);
    await publish(fs, lib(exhibit("a", [item(ONE), item(TWO)])), { ...media, generation: "older" });
    await seedWritableFs(fs, { "archie-files.json": old, "a/assets/my.pdf": "MINE" });
    const { unproven, inTheWay } = await publish(fs, lib(exhibit("a", [item(ONE)])), site);
    expect([unproven, inTheWay]).toEqual([["a/assets/my.pdf"], []]);
    expect((await paths(fs)).filter((path) => path.includes(TWO))).toEqual([]);
  });
});

/** The disk is full from the `n`th file on. */
const until = (fs: Filesystem, n: number): Filesystem => {
  const wrap = (d: FsDirectory): FsDirectory => ({
    getDirectory: async (name, o) => wrap(await d.getDirectory(name, o)), remove: (name) => d.remove(name), entries: () => d.entries(),
    getFile: async (name, o) => { const f = await d.getFile(name, o); return { readable: () => f.readable(), getFile: () => f.getFile(), size: () => f.size(), writable: async () => { if (n-- <= 0) throw new Error("ENOSPC"); return f.writable(); } }; },
  });
  return { root: async () => wrap(await fs.root()) };
};

describe("a write that stops at any file", () => {
  it("loses nothing of the person's, and the next write leaves nothing of Archie's", async () => {
    log = appendDelete(log, note, { lastEditor: asClientId("me") }).log;
    const before = lib(exhibit("a", [item(ONE), item(TWO)], { readings: [{ id: TWO, name: "R" }] })), after = lib(exhibit("a", [item(TWO)]), exhibit("new", [item(ONE)]));
    const clean = new MemoryFilesystem();
    await publish(clean, after, site);
    let done = false;
    for (let n = 0; !done; n++) {
      if (n > 200) throw new Error("the write still does not end when it may write 200 files");
      const fs = new MemoryFilesystem();
      await publish(fs, before, media);
      await seedWritableFs(fs, mine);
      done = await publish(until(fs, n), after, site).then(() => true, (e: Error) => { expect(e.message).toBe("ENOSPC"); return false; });
      const begun = await (await fs.root()).getDirectory("new").then(() => true, () => false); // else it is a folder that the person made
      if (begun) await seedWritableFs(fs, { "new/assets/mine.txt": "MINE" });
      const { taken, inTheWay } = await publish(fs, after, site);
      expect([n, taken, inTheWay]).toEqual([n, [], []]);
      const own: Record<string, string> = { ...mine, ...(begun ? { "new/assets/mine.txt": "MINE" } : {}) };
      await expectMine(fs, own);
      expect((await paths(fs)).filter((path) => !(path in own)), String(n)).toEqual(await paths(clean));
    }
  });
});

// The trees that the tests above write are of this Archie. These are as an older one really left them, with each kind of item.
describe("a tree that an older Archie wrote", () => {
  const old = JSON.parse(readFileSync(new URL("../../test/fixtures/own-files/trees-without-a-list.json", import.meta.url), "utf8")) as { library: Library; log: AnnotationLog; save: Record<string, string>; site: Record<string, string | null> };
  const siteTree = Object.fromEntries(Object.entries({ ...old.save, ...old.site }).filter((e): e is [string, string] => e[1] !== null));
  const bundle = async () => new Map([["archie-viewer.js", '/*! Archie reader */import("./part-2.js")'], ["part-2.js", "/*! Archie reader */"]]);
  const without = (keep: (id: string) => boolean): Library => ({ ...old.library, exhibits: old.library.exhibits.map((e) => ({ ...e, sections: [], objects: e.objects.filter((o) => keep(o.id)) })) });
  describe.each([["a save", old.save, media], ["a site", siteTree, { ...site, notFoundPage: true }]] as const)("%s", (_, tree, base) => {
    const copies = Object.fromEntries(Object.keys(tree).filter((path) => /\/.*\.(?:jpg|mp4|mp3|tif|json)$/.test(path)).map((path) => [path.replace(/(\.\w+)$/, " copy$1"), "MINE"]));
    const start = async () => { const fs = new MemoryFilesystem(); await seedWritableFs(fs, { ...tree, ...copies }); return fs; };
    const write = (fs: Filesystem, library: Library, more: PublishOptions = {}) => publishLibrary(fs, structuredClone(library), (id) => (id === "ex-harbour" ? old.log : []), {
      ...base, getViewerBundle: bundle, ...more, tileObject: (async (_: string, name: string) => (name.endsWith(".jpg") ? pyramid(dziPyramid(900, 600, 512, 1)) : null)) as never });

    it("is written again, and each file in it is known", async () => {
      const fs = await start(), result = await write(fs, old.library);
      expect([result.inTheWay, result.taken, result.changed, result.leftExhibits]).toEqual([[], [], [], []]);
      expect(result.unproven.filter((path) => !(path in copies))).toEqual([]);
      await expectMine(fs, copies);
      expect((await paths(fs)).filter((path) => path.includes("part-1"))).toEqual([]); // the reader has another part now
      const gone = base.presentOnly ? /\/(?:assets-original\/|(?:assets|assets-thumb)\/01KX\d+-|01KX\d+-[^/]*_files\/)(?!.* copy)/ : /^$/; // no website has an original now, or a stored name
      expect((await paths(fs)).filter((path) => gone.test(path))).toEqual([]);
      const { files: listed, tiles } = await list(fs), pictures = Object.keys(tiles).map((of) => of.slice(0, of.indexOf("*")));
      expect(Object.keys(tree).filter((path) => !/part-1|^archie\.json$/.test(path) && !gone.test(path) && !(path in listed) && !pictures.some((of) => path.startsWith(of)))).toEqual([]);
    });
    it("loses each item that is gone, with all its files", async () => {
      const objects = old.library.exhibits.flatMap((e) => e.objects.map((o) => ({ slug: e.slug, objId: o.id, assetName: o.source.replace("/assets/", ""), ...(o.originalName ? { originalName: o.originalName } : {}) })));
      for (const { objId } of objects) {
        const fs = await start(), result = await write(fs, without((id) => id !== objId), { removedObjects: objects.filter((o) => o.objId === objId) });
        expect(result.inTheWay).toEqual([]);
        expect((await paths(fs)).filter((path) => path.includes(objId) && !(path in copies))).toEqual([]);
        await expectMine(fs, copies);
      }
    });
    it("loses or names each exhibit that is gone", async () => {
      for (const { slug } of old.library.exhibits) {
        const fs = await start(), result = await write(fs, { ...old.library, exhibits: old.library.exhibits.filter((e) => e.slug !== slug) }, base === media ? { removedExhibits: [slug] } : {});
        const left = (await paths(fs)).filter((path) => path.startsWith(`${slug}/`) && !(path in copies));
        if (base === media) expect(left).toEqual([]); else expect(result.leftExhibits.map((e) => e.slug)).toEqual([slug]);
        await expectMine(fs, copies);
      }
    });
  });
});

describe("a tree without a good list", () => {
  const copies = { [`a/assets/${ONE}-photo copy.jpg`]: "MINE", [`a/assets/${ONE}-photo-retouched.jpg`]: "MINE", [`a/annotations/history/${ONE}.json`]: "MINE", [`a/canvas/${ONE}/${ONE}.json`]: "MINE" };
  const spoil: [string, (fs: Filesystem) => Promise<unknown>][] = [
    ["an older Archie made it", noList],
    ["the list is cut", async (fs) => seedWritableFs(fs, { "archie-files.json": '{\n "format": "archie-files",\n "ver' })],
    ["it is of another write", async (fs) => seedWritableFs(fs, { "archie-files.json": JSON.stringify({ ...await list(fs), generation: "x" }) })],
    ["the write stopped", (fs) => publish(until(fs, 2), lib(exhibit("a", [item(ONE), item(TWO)], { title: "New" })), media).catch(() => {})],
  ];
  it.each(spoil)("a copy that begins with Archie's id stays, and a site names it: %s", async (_, act) => {
    for (const opts of [media, site]) {
      const fs = new MemoryFilesystem();
      await publish(fs, lib(exhibit("a", [item(ONE), item(TWO)]), exhibit("b", [item(TWO)])), opts);
      await seedWritableFs(fs, copies);
      await act(fs);
      const { unproven } = await publish(fs, lib(exhibit("a", [item(TWO)]), exhibit("b", [item(TWO)])), opts);
      if (opts === site) expect(unproven).toEqual(Object.keys(copies).sort());
      await expectMine(fs, copies);
      await publish(fs, lib(exhibit("b", [item(TWO)])), { ...opts, removedExhibits: ["a"] });
      await expectMine(fs, copies);
      expect((await paths(fs)).filter((path) => path.startsWith("a/") && !(path in copies))).toEqual([]);
    }
  });

  it("search.json comes into the site of an older Archie, is written again, and never over a person's own", async () => {
    const now = lib(exhibit("a", [item(ONE)])), text = (fs: Filesystem) => readText(fs, ["search.json"]);
    const fresh = new MemoryFilesystem();
    await publish(fresh, now, site);
    const good = await text(fresh);
    expect(Object.keys((await list(fresh)).files)).toContain("search.json");
    for (const older of [noList, async (fs: Filesystem) => { // an Archie with a list, from before this file
      const { files: { "search.json": _, ...rest }, ...own } = await list(fs);
      await seedWritableFs(fs, { "archie-files.json": JSON.stringify({ ...own, files: rest }) });
    }]) {
      const fs = new MemoryFilesystem();
      await publish(fs, now, site);
      await (await fs.root()).remove("search.json");
      await older(fs);
      expect(await publish(fs, now, site)).toMatchObject({ inTheWay: [], unproven: [], changed: [] });
      expect(await text(fs)).toBe(good);

      for (const theirs of ['{"items":[{"name":"MINE"}]}', "MINE"]) {
        await (await fs.root()).remove("search.json");
        await older(fs);
        await seedWritableFs(fs, { "search.json": theirs });
        expect((await publish(fs, now, site)).inTheWay).toEqual(["search.json"]);
        expect(await text(fs)).toBe(theirs);
      }
    }
    await noList(fresh); // the list is lost, and the file says itself that it is ours
    expect((await publish(fresh, lib(exhibit("a", [item(TWO)])), site)).inTheWay).toEqual([]);
    expect(await text(fresh)).toContain(TWO);
  });

  it("an exhibit that was deleted from a site of an older Archie can come back to its folder", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(exhibit("a", [item(ONE)]), exhibit("b", [item(TWO)])), site);
    await noList(fs);
    expect((await publish(fs, lib(exhibit("b", [item(TWO)])), site)).leftExhibits).toEqual([{ slug: "a", title: "A" }]);
    const { inTheWay, taken, unproven } = await publish(fs, lib(exhibit("a", [item(TWO)]), exhibit("b", [item(TWO)])), site);
    expect([inTheWay, taken, unproven]).toEqual([[], [], []]);
    expect((await paths(fs)).filter((path) => path.includes(ONE))).toEqual([]);
  });

  it("a text exhibit of an older Archie, with a reading, is written again, and is named when it is gone", async () => {
    for (const opts of [media, site]) {
      const fs = new MemoryFilesystem(), words = exhibit("words", [], { readings: [{ id: "r1", name: "R" }] });
      await publish(fs, lib(exhibit("a", [item(ONE)]), words), opts);
      await noList(fs);
      expect((await publish(fs, lib(exhibit("a", [item(ONE)]), words), opts)).inTheWay).toEqual([]);
      if (opts === media) continue;
      await noList(fs);
      const cards = JSON.parse(await readText(fs, ["exhibits.json"])) as { exhibits: { slug: string }[] };
      await seedWritableFs(fs, { "exhibits.json": JSON.stringify({ ...cards, exhibits: cards.exhibits.filter((c) => c.slug === "a") }) }); // that Archie updated the site after the deletion
      expect((await publish(fs, lib(exhibit("a", [item(ONE)])), opts)).leftExhibits).toEqual([{ slug: "words", title: "WORDS" }]);
    }
  });

  it("a list with nonsense in it stops no write", async () => {
    for (const nonsense of [{ tiles: { [`a/${ONE}-photo.jpg_files`]: { ext: "jpeg" }, [`a/${ONE}.jpg_files/*.jpg`]: { 0: 7 } } }, { files: { "../x": 1, "a/index.html": "big", "a/b.txt": null } }, { files: null, tiles: 3, exhibits: [4, "..", null] }]) {
      const fs = new MemoryFilesystem();
      await publish(fs, lib(exhibit("a", [item(ONE)])), site);
      await seedWritableFs(fs, { "archie-files.json": JSON.stringify({ ...await list(fs), ...nonsense }) });
      await publish(fs, lib(exhibit("a", [item(TWO)])), site);
    }
  });
});

describe("a site that is written again", () => {
  it("has no note of an exhibit that lost its last item", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(exhibit("a", [item(ONE)])), site);
    await publish(fs, lib(exhibit("a", [])), site);
    expect((await paths(fs)).filter((path) => path.includes(ONE))).toEqual([]);
  });

  it("names a deleted exhibit that had no items", async () => {
    const fs = new MemoryFilesystem();
    await publish(fs, lib(exhibit("a", [item(ONE)]), exhibit("words", [])), site);
    expect((await publish(fs, lib(exhibit("a", [item(ONE)])), site)).leftExhibits).toEqual([{ slug: "words", title: "WORDS" }]);
  });

  it.each([["with a page", { "b/index.html": "MINE", "b/p.txt": "MINE" }], ["with a manifest", { "b/index.html": "MINE", "b/manifest.json": '{"mine":1}' }]])("does not call a folder Archie's that the person made after they deleted the old one: %s", async (_, own) => {
    for (const older of [false, true]) {
      const fs = new MemoryFilesystem(), both = lib(exhibit("a", [item(ONE)]), exhibit("b", [item(TWO)])), one = lib(exhibit("a", [item(ONE)]));
      await publish(fs, both, site);
      await publish(fs, one, site);
      await (await fs.root()).remove("b");
      await seedWritableFs(fs, own);
      if (older) await seedWritableFs(fs, { "archie.json": JSON.stringify({ ...JSON.parse(await readText(fs, ["archie.json"])), files: undefined }) });
      expect((await publish(fs, one, site)).leftExhibits).toEqual([]);
      expect((await publish(fs, both, site)).taken).toEqual([{ slug: "b", title: "B" }]);
      await expectMine(fs, own);
    }
  });

  it("says which files the person had changed, also after a write that stopped, and only once", async () => {
    const fs = new MemoryFilesystem(), path = `a/assets/${ONE}.jpg`;
    const again = (to: Filesystem) => publish(to, lib(exhibit("a", [item(ONE)])), site);
    await again(fs);
    await seedWritableFs(fs, { [path]: "MY BETTER PICTURE" });
    for (let n = 1; !(await readText(fs, path.split("/"))).startsWith("full"); n++) {
      if (n > 60) throw new Error(`${path} still has the words of the person after 60 writes, each stopped one file later than the last. Is that the name that Archie gives the file?`);
      await again(until(fs, n)).catch(() => {});
    }
    expect((await again(fs)).changed).toEqual([path]);
    expect((await again(fs)).changed).toEqual([]);
    // An older Archie wrote other pages, and made no list. That was not the person.
    await seedWritableFs(fs, { "a/index.html": "OLDER PAGE", "archie.json": JSON.stringify({ ...JSON.parse(await readText(fs, ["archie.json"])), files: undefined }) });
    expect((await again(fs)).changed).toEqual([]);
  });
});

// Many short stories with a fixed seed. After each step: is each file of the person's there and unchanged? Is something
// left that was removed, and nobody says it? Can the save be opened, with the same content?
describe.each([["a site", site], ["a save", media]] as const)("any order of changes, own files and stops, in %s", (kind, base) => {
  it.each([1, 2, 3, 4])("part %i", async (part) => {
    let seed = part * 7919;
    const random = (n: number) => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return Math.floor((seed / 2 ** 32) * n); };
    const pick = <T>(all: readonly T[]): T => all[random(all.length)]!;
    for (let story = 0; story < 45; story++) {
      const fs = story % 3 ? new MemoryFilesystem() : ignoresCapitals(new MemoryFilesystem());
      let next = 1;
      const id = () => `01KX${String(next++).padStart(22, "0")}`;
      let library = [exhibit("a", [item(id()), item(id())]), exhibit("b", [item(id())])];
      const own: Record<string, string> = {}, gone = new Set<string>(), past: string[] = [];
      let removedExhibits: string[] = [], removedObjects: NonNullable<PublishOptions["removedObjects"]>[number][] = [];
      const write = (to: Filesystem) => publishLibrary(to, lib(...structuredClone(library)), () => [], { ...base, removedExhibits, removedObjects });
      await write(fs);
      for (let step = 0; step < 6; step++) {
        for (let n = random(3) + 1; n > 0; n--) {
          const e = pick(library), what = pick(["add", "remove", "reading", "no reading", "delete", "create", "own", "copy"]);
          past.push(what);
          if (what === "add") e.objects.push(item(id()));
          if (what === "remove") for (const o of e.objects.splice(0, 1)) { gone.add(o.id); removedObjects.push({ slug: e.slug, objId: o.id, assetName: `${o.id}-photo.jpg`, originalName: "photo.tif" }); }
          if (what === "reading") e.readings = [...e.readings ?? [], { id: id(), name: "R" }];
          if (what === "no reading") { for (const r of e.readings ?? []) gone.add(r.id); delete e.readings; }
          if (what === "delete" && library.length > 1) {
            library = library.filter((x) => x !== e);
            removedExhibits.push(e.slug);
            for (const x of [...e.objects, ...e.readings ?? []]) gone.add(x.id);
          }
          const slug = pick(["a", "b", "c"]);
          // In a save Studio gives a new exhibit no address that the folder still has (hasFolderEntry).
          if (what === "create" && !library.some((x) => x.slug === slug) && !(base === media && removedExhibits.includes(slug))) library.push(exhibit(slug, random(4) ? [item(id())] : []));
          if (what === "own") own[pick([`${slug}/`, `${slug}/assets/`, `${slug}/canvas/`, `${slug}/annotations/history/`, `${slug}/x_files/0/`, "_viewer/", ""]) + pick(["mine.txt", "1_2.jpg", "x.json"])] = `MINE ${next++}`;
          const theirs = (await paths(fs)).filter((path) => /\/.*01KX[^/]*$/.test(path) && !(path in own));
          if (what === "copy" && theirs.length > 0) own[pick(theirs).replace(/(\.\w+)$/, " copy$1")] = `MINE ${next++}`;
          await seedWritableFs(fs, own);
        }
        const stops = random(3) === 0;
        past.push(stops ? "STOP" : "WRITE");
        const result = await write(stops ? until(fs, random(45)) : fs).catch((e: Error) => { if (e.message !== "ENOSPC") throw e; return null; });
        const at = `${kind}, part ${part}, story ${story}: ${past.join(", ")}`, all = await files(fs);
        for (const [path, text] of Object.entries(own)) expect(await readText(fs, path.split("/")).catch(() => "GONE"), `${path} in ${at}`).toBe(text);
        if (!result) continue;
        [removedExhibits, removedObjects] = [[], []];
        const told = [...result.unproven, ...result.leftExhibits.map((x) => `${x.slug}/`), ...result.taken.map((x) => `${x.slug}/`)];
        const isTold = (path: string) => path in own || told.some((t) => path === t || (t.endsWith("/") && path.startsWith(t)));
        const left = Object.entries(all).filter(([path, f]) => !isTold(path) && [...gone].some((x) => path.includes(x) || JSON.stringify(f).includes(x)));
        expect(left.map(([path]) => path), at).toEqual([]);
        expect(result.inTheWay, at).toEqual([]);
        const written = library.filter((e) => !result.taken.some((t) => t.slug === e.slug)), clean = new MemoryFilesystem();
        await publishLibrary(clean, lib(...structuredClone(written)), () => [], base);
        expect((await paths(clean)).filter((path) => !(path in all) && !path.endsWith(".DS_Store")), at).toEqual([]);
        const opened = await loadLibrary(fs);
        const content = (of: readonly Exhibit[]) => of.map((e) => [e.slug, e.objects.map((o) => o.id), (e.readings ?? []).map((r) => r.id)]);
        expect(content(opened.library.exhibits), at).toEqual(content(written));
      }
    }
  });
});

describe("the history of a note or a section that somebody took out again", () => {
  const more = appendNew(log, { target: `${BASE}a/canvas/${ONE}`, body: { type: "TextualBody", value: "Theirs", format: "text/plain" }, lastEditor: asClientId("bo") }).log, theirs = more.at(-1)!.logicalId;
  const section = (l: SectionLog, id: string) => appendNewSection(l, { key: sectionKey(asExhibitId("ex-a"), id), order: id, objectId: ONE, title: id, lastEditor: asClientId("bo") }).log;
  const one = section([], "s-1"), both = section(one, "s-2");
  const NOTE = `annotations/history/${theirs}.json`, SECTION = "structure/history/s-2.json";
  const removedObjects = [NOTE, SECTION].map((history) => ({ slug: "a", objId: ONE, history }));
  const write = (fs: Filesystem, notes: AnnotationLog, sections: SectionLog, opts: PublishOptions = {}) => publishLibrary(fs, lib(exhibit("a", [item(ONE)])), () => notes, { ...media, getStructure: () => sections, ...opts });
  const left = async (fs: Filesystem) => (await paths(fs)).filter((p) => p === `a/${NOTE}` || p === `a/${SECTION}`);
  it.each(disks)("goes, and all else stays: %s", async (_, disk) => {
    const fs = await disk();
    await write(fs, more, both);
    const before = await paths(fs);
    await write(fs, log, one); // nobody said that it went: the file can be the only good copy
    expect(await left(fs)).toHaveLength(2);
    await write(fs, log, one, { removedObjects });
    expect(await paths(fs)).toEqual(before.filter((p) => p !== `a/${NOTE}` && p !== `a/${SECTION}`));
  });
  it("stays while the library has it, and when a person changed the file", async () => {
    const fs = new MemoryFilesystem();
    await write(fs, more, both);
    await write(fs, more, both, { removedObjects });
    expect(await left(fs)).toHaveLength(2);
    await seedWritableFs(fs, { [`a/${NOTE}`]: "my own words" });
    await write(fs, log, one, { removedObjects });
    expect(await left(fs)).toEqual([`a/${NOTE}`]);
  });
});
