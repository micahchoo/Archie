// The last good list of exhibits (library.json.last), and the one that a closing page left: when each is made, when it
// goes, and what a start does with it after the stored list is lost. The store and the start are real, over memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem, collectFiles, migrateLibraryObjectIds } from "@render/core";
import type { DamagedList } from "./damaged-list.js";
import { keepLastList } from "./last-list.js";
import { bootLibrary, startWith } from "./library-boot.js";
import { removeOldLibraries } from "./library-swap.js";
import { forgetLibraryForTests } from "./open-library.js";
import { parkLibrary } from "./parked-library.js";
import { enqueueSave, resetSaveQueueForTests, saveStatus, setWriterGate } from "./save-queue.svelte.js";
import { saveLibraryMeta, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";
import { findUnusedMedia } from "./unused-media.js";
import { examplesOf } from "./stub-examples.js";

const PROJECT = "archie-demo-project", MARKER = '{"idScheme":2}', PARKED = "archie.parkedLibrary";
const item = (id: string, source = `/assets/${id}.png`) => ({ id, source, label: id, width: 4, height: 4 });
const exhibit = (slug: string, more: object = {}): ExhibitMeta => ({ id: `ex-${slug}`, slug, title: slug.toUpperCase(), objects: [item(`ex-${slug}.o1`), item(`ex-${slug}.o2`)], ...more }) as ExhibitMeta;
const EXAMPLE = exhibit("example", { seedVersion: 1 });
const SECTIONS = [{ id: "s1", title: "One", objectId: "ex-a.o1" }, { id: "s2", title: "Two", objectId: "ex-a.o1" }];
const MINE: LibraryMeta = { title: "Mine", exhibits: [EXAMPLE, exhibit("a", { sections: SECTIONS }), exhibit("b")] };
const text = (library: LibraryMeta) => JSON.stringify(library, null, 2);

let opfs: ReturnType<typeof stubOpfs>, local: Map<string, string>, at: string, shown: LibraryMeta | undefined, saves: number;
const stored = (name = "library.json") => opfs.text(at + name);
const last = () => stored("library.json.last");
const put = (path: string, content: string) => opfs.put(at + path, content);
const boot = async () => {
  resetSaveQueueForTests();
  forgetLibraryForTests();
  shown = undefined;
  saves = 0;
  return bootLibrary({ examples: examplesOf(EXAMPLE), install: (meta) => { shown = meta; }, persist: async () => { saves++; await saveLibraryMeta(shown ?? { exhibits: [EXAMPLE] }); } });
};
const start = async () => { expect(await boot()).toBeNull(); await keepLastList(); };
const refused = async () => { const said = await boot(); expect(said).toBeTypeOf("object"); expect(said).not.toBeNull(); return said as DamagedList; };
/** Count the writes that open for `name`. */
function writesOf(name: string) {
  const real = navigator.storage.getDirectory.bind(navigator.storage) as () => Promise<any>;
  const seen = { writes: 0, removals: 0, refuse: false };
  const wrap = (dir: any): any => ({
    getDirectoryHandle: async (...a: any[]) => wrap(await dir.getDirectoryHandle(...a)),
    getFileHandle: async (n: string, o?: object) => { const f = await dir.getFileHandle(n, o); return { ...f, createWritable: async () => { if (n === name) seen.writes++; return f.createWritable(); } }; },
    removeEntry: async (n: string, o?: object) => { if (n === name) { seen.removals++; if (seen.refuse) throw new DOMException("in use", "NoModificationAllowedError"); } return dir.removeEntry(n, o); },
    [Symbol.asyncIterator]: () => dir[Symbol.asyncIterator](),
  });
  vi.stubGlobal("navigator", { ...navigator, storage: { getDirectory: async () => wrap(await real()) } });
  return seen;
}

beforeEach(() => {
  opfs = stubOpfs();
  local = stubLocalStorage();
  const session = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) });
  for (const level of ["warn", "error", "info"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  at = `${PROJECT}/`;
  put("id-scheme.json", MARKER);
  put("library.json", text(MINE));
});
afterEach(() => { resetSaveQueueForTests(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the copy", () => {
  it("is written once per start, and only when the list differs from it", async () => {
    const seen = writesOf("library.json.last");
    await start();
    expect([last(), seen.writes]).toEqual([text(MINE), 1]);
    await start();
    expect(seen.writes).toBe(1);
    await saveLibraryMeta({ ...MINE, title: "Renamed" });
    expect([last(), seen.writes, seen.removals]).toEqual([text(MINE), 1, 0]); // an edit does not touch it
    await start();
    expect([last(), seen.writes]).toEqual([text({ ...MINE, title: "Renamed" }), 2]);
  });
  it("is not made with examples only, by a tab that may not write, or of a damaged list", async () => {
    put("library.json", text({ exhibits: [EXAMPLE] }));
    await start();
    expect(last()).toBeUndefined();
    put("library.json", text(MINE));
    expect(await boot()).toBeNull();
    setWriterGate(() => false);
    await keepLastList();
    expect(last()).toBeUndefined();
    setWriterGate(() => true);
    put("library.json", "{");
    await keepLastList();
    expect(last()).toBeUndefined();
  });
  it("does not hurt a start on a full device", async () => {
    expect(await boot()).toBeNull();
    opfs.full(true);
    await expect(keepLastList()).rejects.toThrow(); // App lets it go
    expect([stored(), saveStatus.error]).toEqual([text(MINE), null]);
  });
  it("waits for a save that runs, and then has what that stored", async () => {
    expect(await boot()).toBeNull();
    let go = () => {};
    const save = enqueueSave("library-meta", "Library details", async () => { await new Promise<void>((done) => { go = done; }); await saveLibraryMeta({ ...MINE, exhibits: [EXAMPLE, exhibit("b")] }); });
    const kept = keepLastList();
    await vi.waitFor(() => { go(); expect(last()).toContain('"b"'); });
    await Promise.all([save, kept]);
    expect(last()).not.toContain('"slug": "a"');
  });
  it("is in the directory of the library that is open", async () => {
    opfs.put(`${PROJECT}/id-scheme.json`, JSON.stringify({ idScheme: 3, store: "lib-1a" }));
    put("library.json.last", text(MINE)); // of the library that was open before
    at = `${PROJECT}/lib-1a/`;
    put("id-scheme.json", MARKER);
    put("library.json", text({ exhibits: [exhibit("new")] }));
    await start();
    expect(last()).toContain('"new"');
    await removeOldLibraries();
    expect(opfs.text(`${PROJECT}/library.json.last`)).toBeUndefined();
    expect(last()).toContain('"new"');
  });
  it("goes when the ids of a library change, and is not in the backup from before that", async () => {
    const fs = new MemoryFilesystem(), write = async (name: string, t: string) => { const w = await (await (await (await fs.root()).getDirectory("p", { create: true })).getFile(name, { create: true })).writable(); await w.write(t); await w.close(); };
    await write("library.json", text({ exhibits: [{ ...exhibit("a"), objects: [item("o1")] }] } as LibraryMeta));
    await write("library.json.last", "OLD IDS");
    const dir = await (await fs.root()).getDirectory("p");
    expect(await migrateLibraryObjectIds({ root: async () => dir }, { projectAtRoot: true })).toMatchObject({ migrated: true, snapshotCreated: true });
    expect(Object.keys(await collectFiles(await fs.root())).filter((path) => path.includes(".last"))).toEqual([]);
  });
});

describe("before a save that takes something away, the copy goes", () => {
  const without = (change: (a: any) => object): LibraryMeta => ({ ...MINE, exhibits: MINE.exhibits.map((e) => (e.slug === "a" ? { ...e, ...change(e) } as ExhibitMeta : e)) });
  it.each<[string, LibraryMeta]>([
    ["an exhibit", { ...MINE, exhibits: MINE.exhibits.filter((e) => e.slug !== "b") }],
    ["an item", without((a) => ({ objects: a.objects.slice(1) }))],
    ["the file of an item", without((a) => ({ objects: [item("ex-a.o1", "/assets/other.png"), a.objects[1]] }))],
    ["a section", without(() => ({ sections: SECTIONS.slice(1) }))],
    ["all sections", without(({ sections: _, ...a }) => ({ ...a, sections: undefined }))],
    ["an exhibit from the front page (hidden)", without(() => ({ unlisted: true }))],
  ])("%s", async (_what, next) => {
    await start();
    let atSave: string | undefined;
    const { stringify } = JSON;
    vi.spyOn(JSON, "stringify").mockImplementation((...a: any[]) => { if (a[0] === next) atSave = last() ?? "gone"; return (stringify as any)(...a); });
    await saveLibraryMeta(next);
    expect([atSave, last()]).toEqual(["gone", undefined]); // before the write of the list, not after it
    vi.mocked(JSON.stringify).mockRestore();
    expect(stored()).toBe(text(next));
    await start(); // and the next start makes one of what is there now
    expect(last()).toBe(stored());
  });
  it.each<[string, LibraryMeta]>([
    ["a new exhibit", { ...MINE, exhibits: [...MINE.exhibits, exhibit("c")] }],
    ["another order", without((a) => ({ objects: [...a.objects].reverse(), sections: [...SECTIONS].reverse() }))],
    ["a hidden exhibit that is shown again", MINE],
  ])("but not for %s", async (what, next) => {
    if (what.startsWith("a hidden")) put("library.json", text(without(() => ({ unlisted: true }))));
    await start();
    const before = last();
    await saveLibraryMeta(next);
    expect(last()).toBe(before);
  });
  it("also before the idle write of this start: the copy is then of an earlier one", async () => {
    await start();
    expect(await boot()).toBeNull();
    await saveLibraryMeta({ ...MINE, exhibits: [EXAMPLE, exhibit("a")] });
    expect(last()).toBeUndefined();
  });
  it("when it cannot be removed, the save goes on, and the next save tries again", async () => {
    await start();
    const seen = writesOf("library.json.last");
    seen.refuse = true;
    const next = { ...MINE, exhibits: [EXAMPLE, exhibit("a")] };
    await saveLibraryMeta(next);
    expect([stored(), last()]).toEqual([text(next), text(MINE)]);
    seen.refuse = false;
    await saveLibraryMeta({ ...next, title: "Later" });
    expect(last()).toBeUndefined();
  });
});

describe.each([["empty", ""], ["torn", text(MINE).slice(0, 90)], ["gone", null]])("the list is %s", (_how, damage) => {
  const lose = () => { if (damage !== null) return put("library.json", damage); return removeList(); };
  const removeList = async () => (await (await navigator.storage.getDirectory() as any).getDirectoryHandle(PROJECT)).removeEntry("library.json");
  it("the start offers the copy, and changes nothing before the person opens it", async () => {
    await start();
    put("exhibits/later/assets/x.png", "x");
    put("exhibits/a/annotations/history/N.json", "{}");
    await lose();
    const before = opfs.dump(), said = await refused();
    expect(said.best).toMatchObject({ from: "last", exhibits: ["A", "B"], items: 4, absent: ["later"] });
    expect(said.best!.at).toBeTypeOf("number");
    expect([opfs.dump(), saves]).toEqual([before, 0]);

    startWith("last");
    expect(await boot()).toBeNull();
    expect(shown).toEqual(MINE);
    expect([stored(), stored("library.json.corrupt")]).toEqual([text(MINE), damage ?? ""]);
    // The media of what the list does not name stay.
    const space = { store: async () => {}, onScreen: () => [shown], openExhibit: () => null, titleOf: () => null, endUndo: () => {}, state: () => ({ readOnly: false, tookOver: false, importing: false, copying: false, busy: false }) };
    Object.assign(navigator, { locks: { query: async () => ({ held: [{ name: "archie.open-tab" }] }) } });
    expect(await findUnusedMedia(space)).toMatchObject({ bytes: 0, damaged: { place: "library.json.corrupt" } });
    expect(await boot()).toBeNull(); // the answer counted once
  });
  it("a list that the closing page left is newer, so that one is offered; the older copy goes with it", async () => {
    await start();
    const typed = { ...MINE, title: "Typed at the end", exhibits: [EXAMPLE, exhibit("a")] };
    parkLibrary(typed);
    await lose();
    expect((await refused()).best).toMatchObject({ from: "parked", exhibits: ["A"], at: expect.any(Number) });
    expect(local.has(PARKED)).toBe(true);
    startWith("parked");
    expect(await boot()).toBeNull();
    expect(shown!.title).toBe("Typed at the end");
    expect([stored(), last(), local.has(PARKED)]).toEqual([text(typed), undefined, false]);
  });
  it("a new list drops both", async () => {
    await start();
    parkLibrary(MINE);
    await lose();
    await refused();
    startWith("new");
    expect(await boot()).toBeNull();
    expect(await boot()).toBeNull(); // App's own save drops the parked one at once, and a start does too
    expect([JSON.parse(stored()!).exhibits.length, last(), local.has(PARKED)]).toEqual([1, undefined, false]);
  });
  it("a tab that may not write offers no list", async () => {
    await start();
    await lose();
    resetSaveQueueForTests();
    forgetLibraryForTests();
    setWriterGate(() => false);
    startWith("last");
    const before = opfs.dump();
    expect(await bootLibrary({ examples: examplesOf(), install: () => {}, persist: async () => {} })).toMatchObject({ best: null, mayStartNew: false });
    expect(opfs.dump()).toBe(before);
  });
});

describe("the list is lost", () => {
  it("and the copy is all that is left: it is no first visit", async () => {
    await start();
    put("library.json", "");
    expect((await refused()).best).toMatchObject({ from: "last" });
  });
  it("a list that was parked for another library is not offered", async () => {
    await start();
    local.set(PARKED, JSON.stringify({ over: ["x"], library: { exhibits: [exhibit("other")] }, of: "lib-9", at: 1 }));
    put("library.json", "");
    expect((await refused()).best).toMatchObject({ from: "last" });
  });
  it("one that an older Archie parked is offered without a date", async () => {
    put("library.json", "");
    put("exhibits/a/assets/x.png", "x");
    local.set(PARKED, JSON.stringify({ over: ["x"], library: MINE }));
    expect((await refused()).best).toMatchObject({ from: "parked", at: null });
  });
  it("a copy that is damaged too is not offered", async () => {
    await start();
    put("library.json", "");
    put("library.json.last", "{");
    expect((await refused()).best).toBeNull();
  });
  it("on a full device nothing changes, the person hears it, and the list is still offered", async () => {
    await start();
    put("library.json", "torn");
    startWith("last");
    opfs.full(true);
    expect(await refused()).toMatchObject({ problem: expect.stringMatching(/did not open that list.*space/), best: { from: "last" } });
    expect([stored(), last(), saves]).toEqual(["torn", text(MINE), 0]);
    opfs.full(false);
    startWith("last");
    expect(await boot()).toBeNull();
    expect(stored("library.json.corrupt")).toBe("torn");
  });
  it("a list that is whole again is opened, not the copy", async () => {
    await start();
    put("library.json", text({ ...MINE, title: "Repaired" }));
    startWith("last");
    expect(await boot()).toBeNull();
    expect(shown!.title).toBe("Repaired");
  });
  it("opening it ends the link to the folder first, because the copy there can be newer", async () => {
    await start();
    local.set("archie.activeBinding.v1", JSON.stringify({ kind: "folder", name: "picked", handleKey: "k" }));
    put("library.json", "");
    expect((await refused()).savedTo).toEqual({ kind: "folder", name: "picked" });
    startWith("last");
    expect(await boot()).toBeNull();
    expect(local.has("archie.activeBinding.v1")).toBe(false);
  });
});
