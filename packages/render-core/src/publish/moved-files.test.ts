// What a save leaves behind when an item goes to another exhibit, or an exhibit gets another address (ADR-0031): in the
// linked folder nothing of the old place that Archie wrote, but not before the new place is there.
import { describe, expect, it } from "vitest";
import { loadLibrary, publishLibrary, type PublishOptions } from "./site.js";
import { collectFiles } from "./snapshot.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { seedWritableFs } from "../fs/conformance.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { appendEdit, appendNew } from "../spine/log.js";
import { readdressLog, type Move } from "../spine/readdress.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AnnotationLog } from "../wadm/types.js";
import type { AObject, Exhibit, Library } from "../model/model.js";

const BASE = "https://u.gh.io/lib/", ONE = "01KX0000000000000000000001", TWO = "01KX0000000000000000000002", me = asClientId("me");
const item = (id: string): AObject => ({ id: asObjectId(id), source: `/assets/${id}.jpg`, label: id, width: 60, height: 40 });
const exhibit = (slug: string, objects: AObject[]): Exhibit => ({ id: asExhibitId(`ex-${slug}`), slug, title: slug.toUpperCase(), objects });
const lib = (...exhibits: Exhibit[]): Library => ({ id: asLibraryId("lib"), title: "Lib", exhibits });
const opts: PublishOptions = { baseUrl: BASE, getAsset: async (_, name) => new Blob([`full ${name}`]) };

const words = (value: string) => ({ type: "TextualBody" as const, value, format: "text/plain" });
/** One note on each item: the first has an old wording, which only the history has. */
const first = appendNew([], { target: `${BASE}a/canvas/${ONE}`, body: words("Old wording"), lastEditor: me });
const onOne: AnnotationLog = appendEdit(first.log, first.record.logicalId, { body: words("New wording"), lastEditor: me }).log;
const onTwo: AnnotationLog = appendNew([], { target: `${BASE}a/canvas/${TWO}`, body: words("Two"), lastEditor: me }).log;
const moved = (log: AnnotationLog, move: Move) => readdressLog(log, [move], BASE, () => undefined);
const PAGE = `a/annotations/history/${first.record.logicalId}.json`;

type Logs = Record<string, AnnotationLog>;
const save = (fs: Filesystem, library: Library, logs: Logs, more: PublishOptions = {}) => publishLibrary(fs, library, (id) => logs[id] ?? [], { ...opts, ...more });
const files = async (fs: Filesystem) => collectFiles(await fs.root());
const under = async (fs: Filesystem, slug: string) => Object.keys(await files(fs)).filter((path) => path.startsWith(`${slug}/`)).sort();

const BEFORE = lib(exhibit("a", [item(ONE), item(TWO)]), exhibit("b", []));
const AFTER = lib(exhibit("a", [item(TWO)]), exhibit("b", [item(ONE)]));
const beforeLogs: Logs = { "ex-a": [...onOne, ...onTwo] };
const afterLogs: Logs = { "ex-a": onTwo, "ex-b": moved(onOne, { from: { slug: "a", objectId: ONE }, to: { slug: "b" } }) };
const gone: PublishOptions = { removedObjects: [{ slug: "a", objId: ONE, assetName: `${ONE}.jpg` }] };
const folder = async () => { const fs = new MemoryFilesystem(); await save(fs, BEFORE, beforeLogs); return fs; };
const autosave: PublishOptions = { incremental: { exhibits: new Set(["a", "b"]), reassets: new Set(["b"]) } };

/** The disk stops at the first write to a path that starts with `at`. */
const stopsAt = (fs: Filesystem, at: string): Filesystem => {
  const wrap = (d: FsDirectory, path: string): FsDirectory => ({
    getDirectory: async (n, o) => wrap(await d.getDirectory(n, o), `${path}${n}/`),
    getFile: async (n, o) => { if (o?.create && `${path}${n}`.startsWith(at)) throw new Error("the disk is full"); return d.getFile(n, o); },
    remove: (n) => d.remove(n), entries: () => d.entries(),
  });
  return { root: async () => wrap(await fs.root(), "") };
};

describe("an item goes to another exhibit", () => {
  it.each([["a save", {}], ["an autosave", autosave]])("%s takes the old place out of the folder, with the history of its notes", async (_, how) => {
    const fs = await folder();
    await seedWritableFs(fs, { "a/annotations/history/mine.json": "MINE", "a/letter.txt": "MINE" });
    await save(fs, AFTER, afterLogs, { ...how, ...gone });
    expect((await under(fs, "a")).filter((path) => path.includes(ONE) || path === PAGE)).toEqual([]);
    expect(await under(fs, "b")).toContain(PAGE.replace("a/", "b/"));
    expect(await under(fs, "a")).toEqual(expect.arrayContaining(["a/annotations/history/mine.json", "a/letter.txt", `a/annotations/history/${onTwo[0]!.logicalId}.json`]));
  });

  it("opened again, the folder has the note once, at the new place, also with a page that an earlier save left", async () => {
    const fs = await folder(), page = (await files(fs))[PAGE] as { text: string };
    await save(fs, AFTER, afterLogs, gone);
    await seedWritableFs(fs, { [PAGE]: page.text });
    for (const old of [false, true]) {
      if (old) await (await fs.root()).remove("archie-files.json"); // as an Archie before the list left it
      const loaded = await loadLibrary(fs);
      const places = Object.values(loaded.logs).flat().filter((r) => r.logicalId === first.record.logicalId).map((r) => (typeof r.target === "string" ? r.target : r.target.source));
      expect(new Set(places)).toEqual(new Set([`${BASE}b/canvas/${ONE}`]));
      expect(places).toHaveLength(2);
    }
  });

  it("no website that is made in the folder has the old wording", async () => {
    const fs = await folder();
    await save(fs, AFTER, afterLogs, { presentOnly: true });
    expect(JSON.stringify(await files(fs))).not.toContain("Old wording");
  });

  it("the old place stays when the new one could not be written", async () => {
    const fs = await folder(), before = await under(fs, "a");
    await expect(save(stopsAt(fs, "b/annotations/history/"), AFTER, afterLogs, gone)).rejects.toThrow("the disk is full");
    expect(await under(fs, "a")).toEqual(before);
    await save(fs, AFTER, afterLogs, gone);
    expect(await under(fs, "a")).not.toContain(PAGE);
  });

  it("a history that no exhibit has stays: the note could not be read here, and this can be the only good copy", async () => {
    const fs = await folder();
    await save(fs, BEFORE, { "ex-a": onTwo });
    expect(await under(fs, "a")).toContain(PAGE);
    await save(fs, AFTER, { "ex-a": onTwo, "ex-b": afterLogs["ex-b"]!.slice(0, 1) }, gone); // the new place lacks a version
    expect(await under(fs, "a")).toContain(PAGE);
  });

  it("a page that a person changed stays", async () => {
    const fs = await folder(), page = (await files(fs))[PAGE] as { text: string };
    await seedWritableFs(fs, { [PAGE]: `${page.text}\n\n` });
    const { unproven } = await save(fs, AFTER, afterLogs, gone);
    expect(await under(fs, "a")).toContain(PAGE);
    expect(unproven).toContain(PAGE);
  });

  it("the old picture stays when the new exhibit could not get it", async () => {
    const fs = await folder();
    const result = await save(fs, AFTER, afterLogs, { ...gone, getAsset: async (_, name) => (name.startsWith(ONE) ? null : new Blob([name])) });
    expect(await under(fs, "a")).toContain(`a/assets/${ONE}.jpg`);
    expect(result.waiting).toEqual([{ slug: "a", objId: ONE }]);
  });
});

describe("an exhibit gets another address", () => {
  const RENAMED = lib({ ...exhibit("letters", [item(ONE), item(TWO)]), id: asExhibitId("ex-a") }, exhibit("b", []));
  const logs: Logs = { "ex-a": moved(beforeLogs["ex-a"]!, { from: { slug: "a" }, to: { slug: "letters" } }) };
  const removedExhibits = ["a"];

  it("the old folder goes, but for a person's own files", async () => {
    const fs = await folder();
    await seedWritableFs(fs, { "a/letter.txt": "MINE" });
    const { waiting } = await save(fs, RENAMED, logs, { removedExhibits });
    expect(await under(fs, "a")).toEqual(["a/letter.txt"]);
    expect(waiting).toEqual([]);
  });

  it("the old folder stays whole when the new one could not be written", async () => {
    const fs = await folder(), before = await under(fs, "a");
    await expect(save(stopsAt(fs, "letters/manifest.json"), RENAMED, logs, { removedExhibits })).rejects.toThrow("the disk is full");
    expect(await under(fs, "a")).toEqual(before);
  });

  it("the old folder stays while a person's folder has the new address, and goes when the exhibit is written", async () => {
    const fs = await folder(), before = await under(fs, "a");
    await seedWritableFs(fs, { "letters/index.html": "MINE" });
    const { taken, waiting } = await save(fs, RENAMED, logs, { removedExhibits });
    expect(taken).toHaveLength(1);
    expect(await under(fs, "a")).toEqual(before);
    expect(waiting).toEqual([{ slug: "a" }]);
    await (await fs.root()).remove("letters");
    await save(fs, RENAMED, logs, { removedExhibits });
    expect(await under(fs, "a")).toEqual([]);
  });
});

// A website does not get a list of what went: it can be written long after the move, also by another browser.
describe("a website is written again after an exhibit got another address", () => {
  const site: PublishOptions = { presentOnly: true };
  const at = (slug: string, id: string, ...ids: string[]): Exhibit => ({ ...exhibit(slug, ids.map(item)), id: asExhibitId(id) });
  const website = async (...first: Exhibit[]) => { const fs = new MemoryFilesystem(); await save(fs, lib(...first), {}, site); return fs; };
  /** Without the histories, which go from each old folder. */
  const pages = async (fs: Filesystem, slug: string) => (await under(fs, slug)).filter((path) => !path.includes("/history/"));
  const [NEW, OLD] = [{ slug: "letters", title: "LETTERS" }, { slug: "a", title: "A" }];

  it.each([
    ["in this browser, also when it lost an item meanwhile", at("letters", "ex-a", TWO)],
    ["in a library that was opened from a file, where its id is another one", at("letters", "c", ONE, TWO)],
  ])("the old folder goes: %s", async (_, now) => {
    const fs = await website(at("a", "ex-a", ONE, TWO), at("b", "ex-b"));
    const { leftExhibits, unproven } = await save(fs, lib(now, at("b", "ex-b")), {}, site);
    expect(await under(fs, "a")).toEqual([]);
    expect([leftExhibits, unproven]).toEqual([[], []]);
  });

  it("one without items goes too", async () => {
    const fs = await website(at("a", "ex-a"), at("b", "ex-b"));
    expect((await save(fs, lib(at("letters", "ex-a"), at("b", "ex-b")), {}, site)).leftExhibits).toEqual([]);
    expect(await under(fs, "a")).toEqual([]);
  });

  it("a person's own file stays and is named", async () => {
    const fs = await website(at("a", "ex-a", ONE));
    await seedWritableFs(fs, { "a/letter.txt": "MINE" });
    const { leftExhibits, unproven } = await save(fs, lib(at("letters", "ex-a", ONE)), {}, site);
    expect(await under(fs, "a")).toEqual(["a/letter.txt"]);
    expect([leftExhibits, unproven]).toEqual([[], ["a/letter.txt"]]);
  });

  it("a picture that a person changed stays and is named, but it is not the exhibit", async () => {
    const fs = await website(at("a", "ex-a", ONE)), picture = `a/assets/${ONE}.jpg`;
    await seedWritableFs(fs, { [picture]: "MY BETTER PICTURE" });
    const { leftExhibits, unproven } = await save(fs, lib(at("letters", "ex-a", ONE)), {}, site);
    expect(await under(fs, "a")).toEqual([picture]);
    expect([leftExhibits, unproven]).toEqual([[], [picture]]);
  });

  it("a page that a person changed stays, and the exhibit is named with its new address", async () => {
    const fs = await website(at("a", "ex-a", ONE)), write = () => save(fs, lib(at("letters", "ex-a", ONE)), {}, site);
    await seedWritableFs(fs, { "a/index.html": "MY PAGE" });
    expect((await write()).leftExhibits).toEqual([{ ...OLD, now: NEW }]);
    expect(await under(fs, "a")).toEqual(["a/index.html"]);
    expect((await write()).leftExhibits).toEqual([]); // nothing of Archie's is in it any more, so the folder is theirs
  });

  it("the old folder stays while the new one is not complete, and the exhibit is not called gone", async () => {
    const fs = await website(at("a", "ex-a", ONE)), before = await pages(fs, "a"), now = lib(at("letters", "ex-a", ONE));
    expect((await save(fs, now, {}, { ...site, getAsset: async () => null })).leftExhibits).toEqual([{ ...OLD, now: NEW }]);
    await (await fs.root()).remove("letters");
    await seedWritableFs(fs, { "letters/index.html": "MINE" });
    expect((await save(fs, now, {}, site)).leftExhibits).toEqual([{ ...OLD, now: NEW }]);
    expect(await pages(fs, "a")).toEqual(before);
  });

  it("an exhibit that was deleted stays, also when an item of it went to another exhibit", async () => {
    for (const rest of [[at("b", "ex-b", ONE)], [at("b", "ex-b"), at("c", "ex-c", ONE)]]) {
      const fs = await website(at("a", "ex-a", ONE, TWO), at("b", "ex-b")), before = await pages(fs, "a");
      expect((await save(fs, lib(...rest), {}, site)).leftExhibits).toEqual([OLD]);
      expect(await pages(fs, "a")).toEqual(before);
    }
  });
});
