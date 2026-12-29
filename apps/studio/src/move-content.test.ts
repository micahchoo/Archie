// A move of an exhibit or of items, over the real store, save queue and library, in memory. The first test here is the
// proof of ADR-0031: a page that stops after any single write leaves all of the old, or all of the new.
import { AnnotationSession, MemoryFilesystem, WORKING_IRI_BASE as BASE, asClientId, asExhibitId, appendNewSection, canvasIdFor, libraryToWorking, loadLibrary, mintLogicalId, publishLibrary, readStructureReport, sectionKey, workingToLibrary, writeStructure, type AnnotationLog, type FsDirectory, type LogicalId, type Move } from "@render/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { addressesInStore, isInUse } from "./exhibit-addresses.js";
import { createExhibitSession } from "./exhibit-session.svelte.js";
import { loadImportFreshness, saveImportFreshness } from "./import-freshness.js";
import { bootLibrary } from "./library-boot.js";
import { createLibraryStore } from "./library-meta.svelte.js";
import { moveBack, moveContent, type OpenLibrary } from "./move-content.js";
import { forgetLibraryForTests } from "./open-library.js";
import { parkLibrary, parkedLibrary } from "./parked-library.js";
import { hasParkedNotes, parkNotes, parkedNotes } from "./parked-notes.js";
import { holdSaves, resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { loadLibraryMeta, loadPendingNotes, openExhibitAnnotationsDir, openExhibitStructureDir, saveAssetFile, saveOriginalFile, savePeaks, savePendingNotes, saveThumbFile, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { MOVING_FILE, finishMoves } from "./stopped-move.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";
import { examplesOf } from "./stub-examples.js";

const ada = asClientId("ada");
let disk: MemoryFilesystem, kept: Map<string, string>;
let on: (change: string) => void;
/** A new page over what is stored. */
function newPage(): void {
  resetSaveQueueForTests();
  forgetLibraryForTests();
  on = () => {};
}
beforeEach(() => {
  vi.restoreAllMocks();
  disk = new MemoryFilesystem();
  kept = stubLocalStorage();
  newPage();
  stubStore(watchedFs(disk, (change) => on(change)));
});

const text = (value: string) => [{ type: "TextualBody" as const, value, purpose: "commenting" as const }];
const box = (slug: string, item: string) => ({ source: canvasIdFor(BASE, slug, item), selector: { type: "FragmentSelector" as const, value: "xywh=pixel:1,2,3,4" } });
const item = (id: string, name = `${id}-scan.jpg`) => ({ id, source: `/assets/${name}`, thumbnail: `/assets-thumb/${name}`, label: id, width: 4, height: 3, provenance: { exifOrientation: 6, transform: "rotate(90)", originalName: `raw-${name}` } }) as unknown as ExhibitMeta["objects"][number];
const LINKS = (note: string) => `[all](archie:letters/) [page](archie:letters/#/o/page) [film](archie:letters/#/o/film?t=2) [note](archie:letters/#/a/${note}) [2](archie:letters-2/)`;

/** Letters (two items), Letters 2, and Atlas, whose texts of every kind link to Letters. */
async function library() {
  const onPage = mintLogicalId(), onFilm = mintLogicalId();
  const meta: LibraryMeta = {
    title: "Mine", summary: LINKS(onPage),
    exhibits: [
      { id: "ex-letters", slug: "letters", title: "Letters", objects: [item("page"), item("film")], sections: [{ id: "s1", title: "One", objectId: "page", prose: LINKS(onPage) }] },
      { id: "ex-letters-2", slug: "letters-2", title: "Letters 2", objects: [item("other", "page-scan.jpg")] },
      { id: "ex-atlas", slug: "atlas", title: "Atlas", summary: LINKS(onPage), objects: [{ ...item("map"), summary: LINKS(onPage) }], readings: [{ id: "r", name: "R", prose: LINKS(onPage) }], sections: [{ id: "s1", title: "One", objectId: "map", prose: LINKS(onPage) }] },
    ],
  };
  const lib = createLibraryStore(meta);
  await lib.persist();
  const notes = async (slug: string, all: [LogicalId, string, string][]) => {
    const session = new AnnotationSession(ada), dir = (await openExhibitAnnotationsDir(slug))!;
    for (const [logicalId, on, words] of all) session.createNote({ logicalId, target: box(slug, on), body: text(words) });
    await session.save(dir, { baseUrl: BASE });
    for (const [id, , words] of all) session.editNote(id, { body: text(`${words} again`) });
    const gone = session.createNote({ target: canvasIdFor(BASE, slug, all[0]![1]), body: text("gone") });
    session.deleteNote(gone);
    await session.save(dir, { baseUrl: BASE });
  };
  await notes("letters", [[onPage, "page", LINKS(onFilm)], [onFilm, "film", "Plain"]]);
  await notes("letters-2", [[mintLogicalId(), "other", "Plain"]]);
  await notes("atlas", [[mintLogicalId(), "map", LINKS(onPage)]]);
  for (const slug of ["letters", "atlas"]) {
    const { log } = appendNewSection([], { key: sectionKey(asExhibitId(`ex-${slug}`), "s1"), order: "m", objectId: "page", title: "One", prose: LINKS(onPage), lastEditor: ada, modifiedAt: "t", now: 1 });
    await writeStructure((await openExhibitStructureDir(slug))!, "working", log);
  }
  for (const [slug, name] of [["letters", "page-scan.jpg"], ["letters", "film-scan.jpg"], ["letters-2", "page-scan.jpg"], ["atlas", "map-scan.jpg"]] as const) {
    await saveAssetFile(slug, name, new Blob([`master ${slug} ${name}`]));
    await saveThumbFile(slug, name, new Blob([`thumb ${slug} ${name}`]));
    await saveOriginalFile(slug, `raw-${name}`, new Blob([`raw ${slug} ${name}`]));
  }
  await savePeaks("letters", "film-scan.jpg", { v: 1, duration: 1, peaks: [[1]] });
  await savePendingNotes({ letters: [{ id: "w1", objectId: "page", comment: LINKS(onPage), tags: [] }, { id: "w2", objectId: "film", comment: "", tags: [] }], atlas: [{ id: "w3", objectId: "map", comment: LINKS(onPage), tags: [] }] });
  saveImportFreshness("letters", { baseline: 3, delta: 2 });
  return { lib, onPage, onFilm };
}
const open = (lib: ReturnType<typeof createLibraryStore>, close: OpenLibrary["close"] = async () => true): OpenLibrary =>
  ({ close, now: () => lib.meta, show: (meta) => lib.setMeta(meta), author: () => ada });
async function textsIn(dir: FsDirectory, at = "", all: Record<string, string> = {}): Promise<Record<string, string>> {
  for await (const { name, kind } of dir.entries()) {
    if (kind === "directory") await textsIn(await dir.getDirectory(name), `${at}${name}/`, all);
    else all[at + name] = new TextDecoder().decode(await (await dir.getFile(name)).readable());
  }
  return all;
}
/** All that is stored: every file, and what this browser keeps beside them. */
const stored = async () => ({ files: await textsIn(await disk.root()), kept: Object.fromEntries(kept) });
const paths = async (slug: string) => Object.keys((await stored()).files).flatMap((p) => p.split(`exhibits/${slug}/`)[1] ?? []).sort();
const notesOf = async (slug: string) => (await AnnotationSession.load((await openExhibitAnnotationsDir(slug))!, () => ada)).entries;

const RENAME: Move[] = [{ from: { slug: "letters" }, to: { slug: "post" } }];
const PAGE: Move[] = [{ from: { slug: "letters", objectId: "page" }, to: { slug: "letters-2" } }];

describe("a page that stops after any single write", () => {
  it.each([
    ["an exhibit gets another address", RENAME, null], ["an item goes to another exhibit, where its file name is taken", PAGE, null],
    ["an exhibit gets another address, with an empty list of an older Archie", RENAME, ""], ["an item goes, with old lists of an older Archie", PAGE, '{"items":[{"id":"x","body":"[page](archie:letters/#/o/page)"}]}'],
  ])("%s: the next start has all of the old, or all of the new", async (_, moves, old) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await library();
    if (old !== null) for (const slug of ["letters", "letters-2"]) await put(await disk.root(), `archie-demo-project/exhibits/${slug}/annotations/heads.json`, old);
    const before = await stored();
    const image = { ...before.files }, keptBefore = new Map(kept);
    /** The device as it was before the move, and a new page on it. */
    const again = async () => {
      disk = new MemoryFilesystem();
      for (const [path, content] of Object.entries(image)) await put(await disk.root(), path, content);
      kept.clear();
      for (const [k, v] of keptBefore) kept.set(k, v);
      newPage();
      stubStore(watchedFs(disk, (change) => on(change)));
      const lib = createLibraryStore((await loadLibraryMeta())!);
      return lib;
    };
    /** Every write after the first `n` fails, as for a page that is gone. */
    const stopAfter = (n: number) => { let made = 0; const seen: string[] = []; on = (change) => { if (++made > n) throw new Error("the page is gone"); seen.push(change); }; return seen; };

    let lib = await again();
    const all = stopAfter(Infinity);
    await moveContent(moves, open(lib));
    const after = await stored(), writes = all.length;
    expect(writes).toBeGreaterThan(20);
    expect(after.files).not.toEqual(before.files);

    const ends = { old: 0, new: 0 };
    for (let n = 0; n < writes; n++) {
      lib = await again();
      const seen = stopAfter(n);
      await moveContent(moves, open(lib)).catch(() => {});
      // The next start stops too, after each of its own writes in turn, until one gets to the end.
      for (let m = 0; ; m += 1) {
        newPage();
        stopAfter(m);
        if (await finishMoves().then(() => true, () => false)) break;
      }
      const now = await stored(), counts = seen.some((change) => change.startsWith("fill") && change.endsWith("library.json"));
      expect(now, `after ${n} writes, the last one: ${seen.at(-1)}`).toEqual(counts ? after : before);
      ends[counts ? "new" : "old"] += 1;
    }
    expect(ends.old).toBeGreaterThan(5);
    expect(ends.new).toBeGreaterThan(5);
  }, 120_000);
});
async function put(root: FsDirectory, path: string, content: string): Promise<void> {
  const parts = path.split("/"), name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectory(part, { create: true });
  const w = await (await dir.getFile(name, { create: true })).writable();
  await w.write(content);
  await w.close();
}

describe("an exhibit gets another address", () => {
  it("takes its files, notes, sections and waiting notes along, and every link follows", async () => {
    const { lib } = await library(), before = await paths("letters"), revs = (await notesOf("letters")).map((r) => r.rev);
    const { changed } = await moveContent(RENAME, open(lib));
    expect(await paths("post")).toEqual(before);
    expect(await paths("letters")).toEqual([]);
    expect((await notesOf("post")).map((r) => r.rev)).toEqual(revs);
    const all = JSON.stringify(await stored());
    expect(all).not.toMatch(/archie:letters[/)]|\/letters\/|"letters"/);
    expect(all).toContain("archie:letters-2/");
    expect(all).toContain("archie:post/#/o/film?t=2");
    expect((await loadLibraryMeta())!.exhibits.map((e) => [e.id, e.slug])).toEqual([["ex-letters", "post"], ["ex-letters-2", "letters-2"], ["ex-atlas", "atlas"]]);
    expect(lib.meta).toEqual(await loadLibraryMeta());
    expect(changed.sort()).toEqual(["atlas", "post"]);
    expect(loadImportFreshness("post")).toEqual({ baseline: 3, delta: 2 });
    expect(all).not.toContain(MOVING_FILE);
  });

  it("back again is the same, byte for byte, also for a broken link that named the new address before", async () => {
    const { lib } = await library();
    const both = "[1](archie:letters/) [2](archie:post/) [3](archie:post/#/o/page)";
    lib.patchExhibit("atlas", { summary: both });
    await lib.persist();
    const session = await AnnotationSession.load((await openExhibitAnnotationsDir("letters"))!, () => ada);
    session.createNote({ target: box("letters", "page"), body: text(both) });
    await session.save((await openExhibitAnnotationsDir("letters"))!, { baseUrl: BASE });
    await savePendingNotes({ letters: [{ id: "w1", objectId: "page", comment: both, tags: [] }] });
    const before = await stored();
    const done = await moveContent(RENAME, open(lib));
    expect(JSON.stringify(await stored())).not.toContain("archie:letters/");
    await moveBack(done, open(lib));
    expect(await stored()).toEqual(before);
  });

  it("keeps its id, so a new exhibit does not get the first address", async () => {
    const { lib } = await library();
    await moveContent(RENAME, open(lib));
    expect(["letters", "post", "letters-3"].map((slug) => isInUse(lib.meta.exhibits, slug))).toEqual([true, true, false]);
  });

  it.each(["letters-2", "sample", "Post", "post"])("does not take the address “%s”, which is not free", async (slug) => {
    const { lib } = await library();
    if (slug === "post") await saveAssetFile("post", "left.jpg", new Blob(["of a deleted exhibit"]));
    const before = await stored();
    await expect(moveContent([{ from: { slug: "letters" }, to: { slug } }], open(lib))).rejects.toThrow("is not free");
    expect(await stored()).toEqual(before);
  });

  it("saved to a folder and opened again: each exhibit has its own notes, also one that took the first address", async () => {
    const { lib } = await library();
    const words = async (logs: Record<string, AnnotationLog>) => Object.fromEntries(Object.entries(logs).map(([slug, log]) => [slug, log.map((r) => r.rev).sort()]));
    const letters = (await words({ x: await notesOf("letters") })).x, atlas = (await words({ x: await notesOf("atlas") })).x;
    lib.patchExhibit("letters", { cover: "letters/assets-thumb/page-scan.jpg" }); // what a library that was opened has
    await lib.persist();
    await moveContent(RENAME, open(lib));
    await moveContent([{ from: { slug: "atlas" }, to: { slug: "letters" } }], open(lib));
    const logs = Object.fromEntries(await Promise.all(lib.meta.exhibits.map(async (e) => [e.id, await notesOf(e.slug)] as const)));
    const folder = new MemoryFilesystem();
    await publishLibrary(folder, workingToLibrary(lib.meta), (id) => logs[id]!, { getStructure: async (id, slug) => (await readStructureReport((await openExhibitStructureDir(slug))!, "working", asExhibitId(id))).log });
    const opened = await loadLibrary(folder);
    expect(opened.library.exhibits.map((e) => [e.id, e.title])).toEqual([["post", "Letters"], ["letters-2", "Letters 2"], ["letters", "Atlas"]]);
    expect(await words(opened.logs)).toMatchObject({ post: letters, letters: atlas });
    const files = await textsIn(await folder.root());
    expect(JSON.stringify(files)).not.toMatch(/ex-letters|ex-atlas/);
    expect(JSON.parse(files["exhibits.json"]!).exhibits[0].cover).toMatch(/^post\//);
    const meta = libraryToWorking(opened.library);
    expect(meta.exhibits[2]!.summary).toContain("archie:post/#/o/page");
    expect(["post", "letters"].map((slug) => isInUse(meta.exhibits, slug))).toEqual([true, true]);
  });

  it("moves nothing when the device is full, and says so", async () => {
    const { lib } = await library(), before = await stored(), meta = lib.meta;
    let writes = 0;
    on = (change) => { if (change.startsWith("fill") && ++writes > 9) throw new DOMException("full", "QuotaExceededError"); };
    await expect(moveContent(RENAME, open(lib))).rejects.toThrow(/not enough free space.*Nothing was changed/);
    expect(await stored()).toEqual(before);
    expect(lib.meta).toBe(meta);
  });

  it("a page of notes that is damaged goes along as it is", async () => {
    const { lib } = await library();
    await put(await disk.root(), (Object.keys((await stored()).files).find((p) => p.includes("letters/annotations/history")))!, "{ torn");
    await moveContent(RENAME, open(lib));
    expect(Object.entries((await stored()).files).find(([, c]) => c === "{ torn")?.[0]).toContain("exhibits/post/annotations/history/");
  });
});

describe("while a move has not ended", () => {
  /** The page stops at the first write after the one of library.json. */
  async function stopped() {
    const { lib } = await library();
    let saved = false;
    on = (change) => { if (saved) throw new Error("the page is gone"); saved = change.startsWith("fill") && change.endsWith("library.json"); };
    vi.spyOn(console, "error").mockImplementation(() => {});
    await moveContent(RENAME, open(lib));
    newPage();
  }
  it("no new exhibit gets the old address or the new one", async () => {
    await stopped();
    const isTaken = await addressesInStore("letters");
    expect([isTaken("letters"), isTaken("letters-3")]).toEqual([true, false]);
    expect((await addressesInStore("post"))("post")).toBe(true);
  });
  it("the next start leaves no link to the old address, and tells which exhibits changed", async () => {
    await stopped();
    const end = (await finishMoves())!;
    expect({ ...end, changed: end.changed.sort() }).toMatchObject({ changed: ["atlas", "post"], filled: ["post"], left: [{ slug: "letters" }] });
    expect(JSON.stringify(await stored())).not.toMatch(/archie:letters[/)]/);
  });
  it.each([["exhibit", RENAME], ["item", PAGE]])("an edit that the page could not store any more goes along (%s)", async (what, moves) => {
    const { lib } = await library();
    vi.spyOn(console, "error").mockImplementation(() => {});
    let saved = false;
    on = (change) => {
      if (saved) throw new Error("the page is gone");
      if (!(saved = change.startsWith("fill") && change.endsWith("library.json"))) return;
      // As App does when a page closes: this edit is nowhere else.
      parkLibrary({ ...lib.meta, title: "Edited", exhibits: lib.meta.exhibits.map((e) => (e.slug === "letters" ? { ...e, summary: "New words, [here](archie:letters/#/o/page)" } : e)) });
    };
    await moveContent(moves, open(lib));
    newPage();
    await finishMoves();
    const stored = (await loadLibraryMeta())!, edited = parkedLibrary()!;
    expect(edited.title).toBe("Edited");
    const [letters, ...others] = edited.exhibits, [was, ...rest] = stored.exhibits;
    expect(others).toEqual(rest);
    expect(letters).toEqual({ ...was, summary: `New words, [here](archie:${what === "exhibit" ? "post" : "letters-2"}/#/o/page)` });
  });
  // Another tab took over in the middle of a long copy, and the browser keeps the film of the first one open for a while.
  it.each([["exhibit", RENAME, 3], ["item", PAGE, 2]])("a second copy that could not go at the start goes while the page is open, and no save waits for it (%s)", async (_, moves, media) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { lib } = await library(), before = await stored();
    let isGone = false;
    on = (change) => { if (isGone ||= change.startsWith("fill") && change.endsWith("library.json")) throw new Error("the page is gone"); };
    await moveContent(moves, open(lib)).catch(() => {});
    expect(await stored()).not.toEqual(before);
    newPage();
    let isOpen = true;
    on = (change) => { if (isOpen && /^remove .*exhibits\/(?:post|letters-2)\/assets\/./.test(change)) throw new DOMException("in use", "NoModificationAllowedError"); };
    vi.useFakeTimers();
    try {
      const started = vi.fn();
      void bootLibrary({ examples: examplesOf(), install: () => {}, persist: async () => {} }).then(started);
      await vi.waitFor(() => expect(started).toHaveBeenCalledWith(null), { timeout: 4_500 }); // it moves the clock on
      const left = Object.keys((await stored()).files).filter((path) => !(path in before.files));
      expect(left.map((path) => path.split("/").slice(-2, -1)[0])).toEqual(expect.arrayContaining(["assets", "archie-demo-project"]));
      expect(left).toHaveLength(media); // no other file, so no note is at two places
      await vi.advanceTimersByTimeAsync(5_000);
      let saved = false;
      void holdSaves(["library-meta"], async () => { saved = true; });
      await vi.advanceTimersByTimeAsync(10);
      expect(saved).toBe(true);
      isOpen = false;
      await vi.advanceTimersByTimeAsync(20_000);
    } finally { vi.useRealTimers(); }
    expect(await stored()).toEqual(before);
  });
  it("a tab that may not write leaves it alone", async () => {
    await stopped();
    const before = await stored();
    setWriterGate(() => false);
    expect(await finishMoves()).toBe(null);
    expect(await stored()).toEqual(before);
  });
});

describe("someone who still has the old address", () => {
  const sessionFor = () => createExhibitSession({ baseUrl: BASE, author: () => ada, isTemplate: () => false, seedFor: () => null, markExhibitDirty: () => {}, autosaveToFolder: () => {}, touchBinding: () => {} });

  it("the exhibit that this page has open is stored before the move, and cannot bring the old place back after it", async () => {
    const { lib } = await library(), sess = sessionFor();
    await sess.open("", { slug: "letters", resolveAssets: async () => {} });
    const note = sess.session.createNote({ target: box("letters", "page"), body: text("just now") });
    await moveContent(RENAME, open(lib, async () => { await sess.save("letters"); const ok = sess.parkUnstored(); sess.forgetCurrent(); return ok; }));
    expect((await notesOf("post")).some((r) => r.logicalId === note)).toBe(true);
    sess.session.createNote({ target: box("letters", "page"), body: text("too late") });
    await sess.save("letters");
    expect(await paths("letters")).toEqual([]);
  });
  it("another tab, which had the exhibit open, is refused", async () => {
    const { lib } = await library(), other = sessionFor();
    await other.open("", { slug: "letters", resolveAssets: async () => {} });
    await moveContent(RENAME, open(lib));
    const after = await stored();
    setWriterGate(() => false); // the same page plays the other tab
    other.session.createNote({ target: box("letters", "page"), body: text("from the other tab") });
    await other.save("letters");
    expect(await stored()).toEqual(after);
  });
  it("a note that it parks under the old address goes to the new one at the next start", async () => {
    const { lib } = await library();
    await moveContent(RENAME, open(lib));
    const late = new AnnotationSession(ada);
    late.createNote({ target: box("letters", "page"), body: text("parked") });
    parkNotes("letters", late.entries);
    newPage();
    await finishMoves();
    expect(hasParkedNotes("letters")).toBe(false);
    expect(parkedNotes("post").map((r) => r.target)).toEqual([box("post", "page")]);
  });
  it("so does one that has the address of another place", async () => {
    const { lib } = await library();
    await moveContent(RENAME, open(lib));
    const late = new AnnotationSession(ada);
    late.createNote({ target: { ...box("letters", "page"), source: "https://example.org/lib/letters/canvas/page" }, body: text("parked") });
    parkNotes("letters", late.entries);
    newPage();
    await finishMoves();
    expect(parkedNotes("post").map((r) => r.target)).toEqual([box("post", "page")]);
  });
  it("a tab that may not write moves nothing", async () => {
    const { lib } = await library(), before = await stored();
    setWriterGate(() => false);
    await expect(moveContent(RENAME, open(lib))).rejects.toThrow("read-only");
    expect(await stored()).toEqual(before);
  });
  it("nothing moves when the open exhibit could not be stored", async () => {
    const { lib } = await library(), before = await stored();
    await expect(moveContent(RENAME, open(lib, async () => false))).rejects.toThrow("nothing was moved");
    expect(await stored()).toEqual(before);
  });
});

describe("an item goes to another exhibit", () => {
  it("the notes keep their readings: one with the same name is the same, and the others come along", async () => {
    const { lib } = await library(), dir = async () => (await openExhibitAnnotationsDir("letters"))!;
    const session = await AnnotationSession.load(await dir(), () => ada);
    const ids = ["a-hoax", "a-cipher", "a-abjad", "a-unused"], on = Object.fromEntries(ids.slice(0, 3).map((reading) => [reading, session.createNote({ target: box("letters", "page"), body: text(reading), reading })]));
    await session.save(await dir(), { baseUrl: BASE });
    await savePendingNotes({ letters: [{ id: "w1", objectId: "page", comment: "", tags: [], reading: "a-hoax" }] });
    lib.patchExhibit("letters", { readings: ids.map((id) => ({ id, name: id.slice(2), prose: "[all](archie:letters/#/o/page)" })) });
    lib.patchExhibit("letters-2", { readings: [{ id: "b-hoax", name: "Hoax " }, { id: "a-abjad", name: "Other" }] });
    await lib.persist();
    const before = await stored();

    const done = await moveContent(PAGE, open(lib));
    const readings = lib.meta.exhibits[1]!.readings!, fresh = readings[3]!.id;
    expect(readings.map((r) => [r.id, r.name])).toEqual([["b-hoax", "Hoax "], ["a-abjad", "Other"], ["a-cipher", "cipher"], [fresh, "abjad"]]);
    expect(readings[2]!.prose).toContain("archie:letters-2/#/o/page");
    expect(ids).not.toContain(fresh);
    const now = new Map((await notesOf("letters-2")).map((r) => [r.logicalId, r.reading]));
    expect(ids.slice(0, 3).map((id) => now.get(on[id]!))).toEqual(["b-hoax", "a-cipher", fresh]);
    expect((await loadPendingNotes())["letters-2"]![0]!.reading).toBe("b-hoax");

    await moveBack(done, open(lib));
    expect(await stored()).toEqual(before);
  });

  it("a cover that an earlier publish made from the item does not stay behind; one that somebody chose does", async () => {
    const { lib } = await library(), [page, film] = lib.meta.exhibits[0]!.objects;
    const cover = "https://img.example/page.jpg", { thumbnail: _, provenance: __, ...bare } = page!;
    lib.patchExhibit("letters", { cover, objects: [{ ...bare, source: cover }, film!] });
    await lib.persist();
    await moveContent(PAGE, open(lib));
    expect(lib.meta.exhibits[0]!.cover).toBeUndefined();
    lib.patchExhibit("letters", { cover: "https://img.example/chosen.jpg" });
    await lib.persist();
    await moveContent([{ from: { slug: "letters", objectId: "film" }, to: { slug: "letters-2" } }], open(lib));
    expect(lib.meta.exhibits[0]!.cover).toBe("https://img.example/chosen.jpg");
  });

  it("takes its files, its notes with all versions, and the notes that wait for a place on it", async () => {
    const { lib, onPage, onFilm } = await library(), history = (await notesOf("letters")).filter((r) => r.logicalId === onPage).map((r) => r.rev);
    await moveContent(PAGE, open(lib));
    const [letters, two] = (await loadLibraryMeta())!.exhibits;
    expect(letters!.objects.map((o) => o.id)).toEqual(["film"]);
    expect(two!.objects.map((o) => [o.id, o.source])).toEqual([["other", "/assets/page-scan.jpg"], ["page", "/assets/page-page-scan.jpg"]]);
    const { files } = await stored(), file = (path: string) => Object.entries(files).find(([p]) => p.endsWith(path))?.[1];
    expect(file("letters-2/assets/page-page-scan.jpg")).toBe("master letters page-scan.jpg");
    expect(file("letters-2/assets/page-scan.jpg")).toBe("master letters-2 page-scan.jpg");
    expect(file("letters-2/assets-original/page-raw-page-scan.jpg")).toBe("raw letters page-scan.jpg");
    expect(file("letters/assets/page-scan.jpg")).toBeUndefined();
    const there = (await notesOf("letters-2")).filter((r) => r.logicalId === onPage);
    expect(there.map((r) => [r.rev, r.target])).toEqual(history.map((rev) => [rev, box("letters-2", "page")]));
    expect((await notesOf("letters")).map((r) => r.logicalId)).toEqual([onFilm, onFilm]);
    expect(JSON.stringify(there)).toContain("archie:letters-2/#/o/page");
    expect(JSON.stringify(there)).toContain("archie:letters/#/o/film?t=2");
    expect(JSON.parse(file("pending-notes.json")!)).toMatchObject({ letters: [{ id: "w2" }], "letters-2": [{ id: "w1" }] });
    expect(lib.meta.exhibits[2]!.summary).toBe(`[all](archie:letters/) [page](archie:letters-2/#/o/page) [film](archie:letters/#/o/film?t=2) [note](archie:letters-2/#/a/${onPage}) [2](archie:letters-2/)`);
  });
  it("does not go to an exhibit that has the same item, as two copies of one example do: one of the two would be lost", async () => {
    const { lib } = await library();
    lib.patchExhibit("letters-2", { objects: [...lib.meta.exhibits[1]!.objects, { ...item("page"), label: "Mine" }] });
    await lib.persist();
    const before = await stored();
    await expect(moveContent(PAGE, open(lib))).rejects.toThrow("“Letters 2” already has “page”. Nothing was moved.");
    expect(await stored()).toEqual(before);
    const both = [{ from: { slug: "letters", objectId: "page" }, to: { slug: "atlas" } }, { from: { slug: "letters-2", objectId: "page" }, to: { slug: "atlas" } }];
    await expect(moveContent(both, open(lib))).rejects.toThrow("“Atlas” already has “Mine”");
  });
  it("says which files of a linked folder have no owner any more", async () => {
    const { lib } = await library();
    const { filled, left } = await moveContent(PAGE, open(lib));
    expect(filled).toEqual(["letters-2"]);
    expect(left).toEqual([{ slug: "letters", objId: "page" }, { slug: "letters", objId: "page", assetName: "page-scan.jpg" }, { slug: "letters", objId: "page", originalName: "raw-page-scan.jpg" }]);
  });
  it("a note on an item that stays does not go along because its words link to one that goes", async () => {
    const { lib, onFilm } = await library(), dir = (await openExhibitAnnotationsDir("letters"))!;
    const session = await AnnotationSession.load(dir, () => ada);
    session.editNote(onFilm, { body: text("[page](archie:letters/#/o/page)") });
    await session.save(dir, { baseUrl: BASE });
    await moveContent(PAGE, open(lib));
    const stays = (await notesOf("letters")).filter((r) => r.logicalId === onFilm);
    expect(stays.map((r) => r.target)).toEqual(stays.map(() => box("letters", "film")));
    expect(JSON.stringify(stays.at(-1))).toContain("archie:letters-2/#/o/page");
    expect((await notesOf("letters-2")).some((r) => r.logicalId === onFilm)).toBe(false);
  });
  it("keeps a file that an item which stays uses too", async () => {
    const { lib } = await library();
    lib.patchObjects("letters", new Map([["film", { source: "/assets/page-scan.jpg" } as never]]));
    await lib.persist();
    await moveContent(PAGE, open(lib));
    expect(await paths("letters")).toContain("assets/page-scan.jpg");
  });
  it("back again keeps what came after the move: words, an order, an item, and a note in a reading that came along", async () => {
    const { lib } = await library(), dir = async (slug: string) => (await openExhibitAnnotationsDir(slug))!;
    const session = await AnnotationSession.load(await dir("letters"), () => ada);
    session.createNote({ target: box("letters", "page"), body: text("x"), reading: "hoax" });
    await session.save(await dir("letters"), { baseUrl: BASE });
    lib.patchExhibit("letters", { readings: [{ id: "hoax", name: "Hoax" }], objects: [item("page"), item("film"), item("map")] });
    await lib.persist();
    const done = await moveContent(PAGE, open(lib));
    const there = await AnnotationSession.load(await dir("letters-2"), () => ada);
    there.createNote({ target: box("letters-2", "other"), body: text("new"), reading: "hoax" });
    await there.save(await dir("letters-2"), { baseUrl: BASE });
    lib.patchObjects("letters-2", new Map([["page", { label: "New title" } as never]]));
    lib.patchExhibit("letters", { objects: [item("map"), item("new"), item("film")] });
    await lib.persist();
    await moveBack(done, open(lib));
    const [letters, two] = lib.meta.exhibits;
    expect(letters!.objects.map((o) => [o.id, o.label])).toEqual([["page", "New title"], ["map", "map"], ["new", "new"], ["film", "film"]]);
    expect(two!.objects.map((o) => o.id)).toEqual(["other"]);
    expect(two!.readings?.map((r) => r.id)).toEqual(["hoax"]);
  });
});
