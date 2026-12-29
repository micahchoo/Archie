// exhibit-session.svelte.ts (Archie-94b6):
// a characterization test for the atomic `open()` transition. The module's own header comment says
// it exists SPECIFICALLY to fix a partial-state-visibility bug ("the old inline openExhibit
// interleaved 7 mutations across 2 awaits — partial states visible"). This test pins the invariant
// the fix promises, not any new behavior: at no point during open() may a reader observe a mixed
// session/annDir/storeReady triple — reads mid-transition see only the OLD triple, reads after
// open() settles see only the NEW one, landed together. It also pins what happens when open() fails
// partway through (does state stay on the OLD coherent triple, or does it partially move?).
//
// Observational limit (review, Archie-94b6): these are black-box tests — they can only observe at
// await suspension points that ALREADY exist in open(). A mutation that introduces a NEW await
// between the swap writes opens a mixed-triple window these tests cannot reach (empirically
// verified: all 7 stay green under it). That case is guarded only by the `// no await between
// writes` comment in exhibit-session.svelte.ts — keep the swap batch synchronous.
//
// Harness: store.js's OPFS-touching openExhibitAnnotationsDir is the one production seam this module
// can't run headlessly over — mocked the way replace-structure.test.ts mocks the same module (real
// MemoryFilesystem directories stand in for OPFS dirs, so save()/AnnotationSession.load() run for
// real against them). save-queue.svelte.ts is the REAL singleton (reset per test) — its own doc
// comment says enqueueSave NEVER throws, which is why the failure-midway tests below inject
// rejections at resolveAssets / the incoming dir open / AnnotationSession.load instead: those are
// the only awaits inside open() that can actually reject.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnnotationSession,
  MemoryFilesystem,
  asClientId,
  readAnnotationsReport,
  type FsDirectory,
  type FsFile,
  type W3CTarget,
} from "@render/core";
import { createUndoWire } from "./undo-wire.js";
import { createExhibitSession, type ExhibitSessionDeps } from "./exhibit-session.svelte.js";
import { resetSaveQueueForTests, retryFailedSaves, saveStatus, setWriterGate } from "./save-queue.svelte.js";
import { hasParkedNotes, parkNotes, restoreParkedNotes } from "./parked-notes.js";
import { safeKeys } from "./persisted.js";
import { stubLocalStorage } from "./stub-local-storage.js";

const h = vi.hoisted(() => ({
  /** Per-slug incoming-dir resolver — installed per test; null = "return null" (no OPFS). */
  openDir: null as null | ((slug: string) => Promise<FsDirectory | null>),
  opens: [] as string[],
}));
vi.mock("./store.js", () => ({
  openExhibitAnnotationsDir: async (slug: string): Promise<FsDirectory | null> => {
    h.opens.push(slug);
    return h.openDir ? h.openDir(slug) : null;
  },
}));

const alice = asClientId("alice");
const TARGET: W3CTarget = { type: "SpecificResource", source: "c", selector: { type: "FragmentSelector", value: "xywh=pixel:0,0,5,5" } };

function makeDeps(over: Partial<ExhibitSessionDeps> = {}): ExhibitSessionDeps {
  return {
    baseUrl: "/",
    author: () => alice,
    isTemplate: () => false,
    seedFor: () => null,
    markExhibitDirty: () => {},
    autosaveToFolder: () => {},
    touchBinding: () => {},
    ...over,
  };
}

/** The device takes no page of a note, and gives those that are there. */
async function noRoomForPages(dir: FsDirectory) {
  const history = await dir.getDirectory("history", { create: true });
  return vi.spyOn(dir, "getDirectory").mockImplementation(async () => ({
    getDirectory: (name, o) => history.getDirectory(name, o), entries: () => history.entries(), remove: (name) => history.remove(name),
    getFile: async (name, o) => { if (o?.create) throw new DOMException("full", "QuotaExceededError"); return history.getFile(name, o); },
  }));
}
async function makeDir(): Promise<FsDirectory> {
  return new MemoryFilesystem().root();
}

/** Drain pending microtasks (a setTimeout(0) macrotask always runs after they've settled) — the same
 *  idiom binding-store.svelte.test.ts uses to observe state between two `await`s inside open(). */
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

beforeEach(() => {
  h.openDir = null;
  h.opens = [];
  resetSaveQueueForTests();
  stubLocalStorage();
});

describe("exhibit-session — open() baseline (session/annDir/storeReady land together)", () => {
  it("opening a bound (non-template) exhibit flips storeReady and binds the annDir in the same call", async () => {
    const dirA = await makeDir();
    h.openDir = async () => dirA;
    const s = createExhibitSession(makeDeps());

    expect(s.storeReady).toBe(false); // boot: no exhibit open yet

    await s.open("boot", { slug: "A", resolveAssets: async () => {} });

    expect(s.storeReady).toBe(true);
    expect(h.opens).toEqual(["A"]);
    // annDir isn't exposed by a getter — prove it landed by round-tripping a note through save().
    const id = s.session.createNote({ target: TARGET });
    s.markDirty();
    await s.save("A");
    const report = await readAnnotationsReport(dirA, "working");
    expect(report.log.some((r) => r.logicalId === id)).toBe(true);
  });

  it("opening a TEMPLATE exhibit: storeReady flips to false and the session flips to a fresh one, together", async () => {
    const dirA = await makeDir();
    h.openDir = async () => dirA;
    const s = createExhibitSession(makeDeps({ isTemplate: (slug) => slug === "tmpl" }));
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    const sessA = s.session;
    expect(s.storeReady).toBe(true);

    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const openPromise = s.open("A", { slug: "tmpl", resolveAssets: () => gate });

    await flush(); // outgoing flush (save("A")) has resolved; open() is now parked on resolveAssets()
    expect(s.session).toBe(sessA); // still the OLD pair
    expect(s.storeReady).toBe(true);

    release();
    await openPromise;

    expect(s.session).not.toBe(sessA); // NEW session
    expect(s.storeReady).toBe(false); // NEW storeReady — landed together with the session swap
    expect(h.opens).toEqual(["A"]); // the template path never opens an annDir for "tmpl"
  });
});

it("an author's exhibit with an example's slug opens with its own notes only", async () => {
  const dir = await makeDir();
  h.openDir = async () => dir;
  const example = async () => { const seeded = new AnnotationSession(alice); seeded.createNote({ target: TARGET }); return seeded; };
  const s = createExhibitSession(makeDeps({ seedFor: () => example }));
  await s.open("boot", { slug: "sampler", resolveAssets: async () => {} });
  expect(s.session.notes()).toEqual([]);
  expect((await readAnnotationsReport(dir, "working")).log).toEqual([]);
});

it("an example whose notes don't load is not opened, and leaves no notes of another exhibit to copy", async () => {
  const s = createExhibitSession(makeDeps({ isTemplate: (slug) => slug === "sampler", seedFor: () => () => Promise.reject(new Error("gone")) }));
  await s.open("boot", { slug: "mine", resolveAssets: async () => {} });
  s.session.createNote({ target: TARGET });
  expect(await s.open("mine", { slug: "sampler", resolveAssets: async () => {} })).toBe(false);
  expect(s.session.notes()).toEqual([]);
});

describe("exhibit-session — open() is atomic: no reader ever observes a mixed triple", () => {
  it("mid-transition reads (across BOTH internal awaits) see only the OLD triple; the swap lands together once open() settles", async () => {
    const dirA = await makeDir();
    const dirB = await makeDir();
    h.openDir = async () => dirA;
    const s = createExhibitSession(makeDeps());
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    const sessA = s.session;
    expect(s.storeReady).toBe(true);

    let releaseAssets!: () => void;
    const assetsGate = new Promise<void>((res) => { releaseAssets = res; });
    let releaseDir!: (d: FsDirectory) => void;
    const dirGate = new Promise<FsDirectory>((res) => { releaseDir = res; });
    h.openDir = async () => dirGate; // the INCOMING dir open now pauses on dirGate

    const openPromise = s.open("A", { slug: "B", resolveAssets: () => assetsGate });

    // Window 1: open() is parked on resolveAssets(), before step 3 (the incoming dir/session compute)
    // has even started — nothing about the incoming exhibit has been touched yet.
    await flush();
    expect(s.session).toBe(sessA);
    expect(s.storeReady).toBe(true);
    expect(h.opens).toEqual(["A"]); // "B"'s dir has not been requested yet

    releaseAssets();
    // Window 2: resolveAssets settled, open() is now parked on the incoming dir open — still strictly
    // BEFORE any state write (step 4, the swap, hasn't run).
    await flush();
    expect(s.session).toBe(sessA); // STILL the OLD pair
    expect(s.storeReady).toBe(true);
    expect(h.opens).toEqual(["A", "B"]); // requested, but not yet resolved

    releaseDir(dirB);
    await openPromise;

    // Post-swap: the NEW triple, observed together — never staggered.
    expect(s.session).not.toBe(sessA);
    expect(s.storeReady).toBe(true);
    const id = s.session.createNote({ target: TARGET });
    s.markDirty();
    await s.save("B");
    const reportB = await readAnnotationsReport(dirB, "working");
    expect(reportB.log.some((r) => r.logicalId === id)).toBe(true); // the NEW annDir is really dirB
  });

  it("the outgoing exhibit's flush (prevSlug) writes under the OLD annDir before the swap — never the incoming one", async () => {
    const dirA = await makeDir();
    const dirB = await makeDir();
    h.openDir = async (slug) => (slug === "A" ? dirA : dirB);
    const s = createExhibitSession(makeDeps());
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });

    const id = s.session.createNote({ target: TARGET });
    s.markDirty(); // a dirty edit against A, never flushed by autosave (debounced, never fires in-test)

    await s.open("A", { slug: "B", resolveAssets: async () => {} }); // opening B must flush A first

    const reportA = await readAnnotationsReport(dirA, "working");
    expect(reportA.log.some((r) => r.logicalId === id)).toBe(true); // landed in A's dir
    const reportB = await readAnnotationsReport(dirB, "working");
    expect(reportB.log.some((r) => r.logicalId === id)).toBe(false); // never touched B's dir
  });
});

describe("exhibit-session — openSlug names the exhibit the session belongs to", () => {
  it("stays on the outgoing exhibit until the swap, and moves with the session", async () => {
    const dirs: Record<string, FsDirectory> = { A: await makeDir(), B: await makeDir() };
    h.openDir = async (slug) => dirs[slug]!;
    const s = createExhibitSession(makeDeps());
    expect(s.openSlug).toBeUndefined(); // nothing opened yet
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    const noteOfA = s.session.createNote({ target: TARGET });
    const sessA = s.session;

    let release!: () => void;
    const gate = new Promise<void>((res) => { release = res; });
    const opening = s.open("A", { slug: "B", resolveAssets: () => gate });
    await flush();
    expect(s.session.entries.map((r) => r.logicalId)).toEqual([noteOfA]);
    expect(s.openSlug).toBe("A");

    release();
    await opening;
    expect(s.session).not.toBe(sessA);
    expect(s.openSlug).toBe("B");
  });

  it("an open that a later one overtook changes nothing and says so, also for the same exhibit", async () => {
    const dirs: Record<string, FsDirectory> = { A: await makeDir(), B: await makeDir(), Z: await makeDir() };
    h.openDir = async (slug) => dirs[slug]!;
    const s = createExhibitSession(makeDeps());
    await s.open("boot", { slug: "Z", resolveAssets: async () => {} });
    const release: (() => void)[] = [];
    const held = () => new Promise<void>((r) => { release.push(r); });
    const first = s.open("Z", { slug: "A", resolveAssets: held });
    const between = s.open("A", { slug: "B", resolveAssets: async () => {} });
    const second = s.open("B", { slug: "A", resolveAssets: held });
    await vi.waitFor(() => expect(release).toHaveLength(2));
    release[0]!();
    const early = [await first, await between];
    expect(s.openSlug).toBe("Z");
    expect(early).toEqual([false, false]);
    release[1]!();
    expect(await second).toBe(true);
    expect(s.openSlug).toBe("A");
  });

  it("stays on the outgoing exhibit when the next one cannot be opened", async () => {
    const dirA = await makeDir();
    h.openDir = async (slug) => (slug === "A" ? dirA : Promise.reject(new Error("dir open boom")));
    const s = createExhibitSession(makeDeps());
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    await expect(s.open("A", { slug: "B", resolveAssets: async () => {} })).rejects.toThrow("dir open boom");
    expect(s.openSlug).toBe("A");
  });

  it("names a bundled example too, and nothing once the exhibit is forgotten", async () => {
    const s = createExhibitSession(makeDeps({ isTemplate: (slug) => slug === "tmpl" }));
    await s.open("boot", { slug: "tmpl", resolveAssets: async () => {} });
    expect(s.openSlug).toBe("tmpl");
    s.forgetCurrent();
    expect(s.openSlug).toBeNull(); // null, not undefined: the session left behind belongs to no exhibit
  });
});

describe("exhibit-session — open() failing midway leaves the OLD coherent triple untouched", () => {
  it("a rejection in resolveAssets (before the incoming dir is even requested) leaves session/storeReady/annDir exactly as they were", async () => {
    const dirA = await makeDir();
    h.openDir = async () => dirA;
    const s = createExhibitSession(makeDeps());
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    const sessA = s.session;
    h.opens = []; // reset the counter for the assertion below

    const boom = new Error("resolveAssets boom");
    await expect(s.open("A", { slug: "B", resolveAssets: async () => { throw boom; } })).rejects.toThrow(boom);

    expect(s.session).toBe(sessA); // unchanged
    expect(s.storeReady).toBe(true); // unchanged
    expect(h.opens).toEqual([]); // step 3 (incoming dir open) never ran
  });

  it("a rejection opening the incoming annDir leaves the OLD triple untouched — including the OLD annDir binding", async () => {
    const dirA = await makeDir();
    h.openDir = async (slug) => (slug === "A" ? dirA : Promise.reject(new Error("dir open boom")));
    const s = createExhibitSession(makeDeps());
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    const sessA = s.session;

    await expect(s.open("A", { slug: "B", resolveAssets: async () => {} })).rejects.toThrow("dir open boom");

    expect(s.session).toBe(sessA);
    expect(s.storeReady).toBe(true);
    // The OLD annDir binding is still intact (not nulled, not swapped) — a subsequent save still
    // reaches A's dir, proving the failed transition left the non-reactive `annDir` local alone too.
    const id = s.session.createNote({ target: TARGET });
    s.markDirty();
    await s.save("A");
    const report = await readAnnotationsReport(dirA, "working");
    expect(report.log.some((r) => r.logicalId === id)).toBe(true);
  });

  it("a rejection loading the incoming log leaves the OLD triple untouched", async () => {
    const dirA = await makeDir();
    const dirB = await makeDir();
    h.openDir = async (slug) => (slug === "A" ? dirA : dirB);
    const s = createExhibitSession(makeDeps());
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    const sessA = s.session;

    const loadSpy = vi.spyOn(AnnotationSession, "load").mockRejectedValueOnce(new Error("load boom"));
    try {
      await expect(s.open("A", { slug: "B", resolveAssets: async () => {} })).rejects.toThrow("load boom");
    } finally {
      loadSpy.mockRestore();
    }

    expect(s.session).toBe(sessA);
    expect(s.storeReady).toBe(true);
  });
});

describe("parkPending — the page may be closing", () => {
  const parkedText = (slug = "A") => safeKeys(`archie.parkedNotes.${slug}.`).map((key) => localStorage.getItem(key)).join();

  async function opened(over: Partial<ExhibitSessionDeps> = {}) {
    const dir = await makeDir();
    h.openDir = async () => dir;
    const s = createExhibitSession(makeDeps(over));
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    /** The edit path App takes: change the log, mark it unsaved, start the autosave delay. */
    const edit = () => {
      const id = s.session.createNote({ target: TARGET });
      s.markDirty();
      s.scheduleSave("A");
      return id;
    };
    const stored = async () => (await readAnnotationsReport(dir, "working")).log.map((r) => r.logicalId);
    const restart = () => restoreParkedNotes("A", dir, () => alice, "/");
    return { s, dir, edit, stored, restart };
  }

  it("keeps an edit that never reached storage", async () => {
    const { s, edit, stored, restart } = await opened();
    const id = edit();
    s.parkPending();
    await flush();
    expect(await stored()).not.toContain(id); // a closing page writes nothing: the write could be cut in half
    await restart();
    expect(await stored()).toContain(id);
    expect(hasParkedNotes("A")).toBe(false);
  });

  it("adds to what storage holds by then, and replaces none of it", async () => {
    const { s, dir, edit, stored, restart } = await opened();
    const id = edit();
    const other = await AnnotationSession.load(dir, alice);
    const theirs = other.createNote({ target: TARGET });
    await other.save(dir, { baseUrl: "/" });
    s.parkPending();
    await flush();
    await restart();
    expect((await stored()).sort()).toEqual([id, theirs].sort());
  });

  it("lets go of parked notes once a save has stored them, and not before", async () => {
    const { s, edit } = await opened();
    edit();
    const running = s.save("A"); // holds the first edit only
    const second = edit();
    s.parkPending();
    await running;
    expect(parkedText()).toContain(second);
    await s.save("A");
    expect(hasParkedNotes("A")).toBe(false);
  });

  it("covers a save that is still running", async () => {
    const { s, edit } = await opened();
    const id = edit();
    s.cancelPendingSave();
    const running = s.save("A");
    s.parkPending();
    expect(parkedText()).toContain(id);
    await running;
    expect(hasParkedNotes("A")).toBe(false);
  });

  it("parks nothing for a cancelled save, a forgotten exhibit or a read-only tab", async () => {
    const a = await opened();
    a.edit();
    a.s.cancelPendingSave();
    a.s.parkPending();
    expect(hasParkedNotes("A")).toBe(false);

    const b = await opened();
    b.edit();
    b.s.forgetCurrent();
    b.s.parkPending();
    expect(hasParkedNotes("A")).toBe(false);

    const c = await opened();
    c.edit();
    setWriterGate(() => false);
    c.s.parkPending();
    expect(hasParkedNotes("A")).toBe(false);
    c.s.cancelPendingSave();
    c.s.parkUnstored(); // the tab is about to take the role: now its notes are wanted
    expect(hasParkedNotes("A")).toBe(true);
  });

  it("parks under the exhibit the edit belongs to, also while another one is opening", async () => {
    const { s, edit } = await opened();
    const id = edit();
    const opening = s.open("A", { slug: "B", resolveAssets: async () => {} }); // still storing A
    s.parkPending();
    expect(parkedText("A")).toContain(id);
    expect(hasParkedNotes("B")).toBe(false);
    await opening;
  });

  it("a note that could not be stored is there when the author comes back to its exhibit, and stays", async () => {
    const { s, dir, edit, stored } = await opened();
    const noSpace = await noRoomForPages(dir);
    const refused = edit();
    const other = await makeDir();
    h.openDir = async (slug) => (slug === "A" ? dir : other);
    await s.open("A", { slug: "B", resolveAssets: async () => {} });
    expect(saveStatus.unstored).not.toBeNull();
    noSpace.mockRestore();
    await s.open("B", { slug: "A", resolveAssets: async () => {} });
    expect(s.session.entries.map((r) => r.logicalId)).toEqual([refused]);
    const later = edit();
    await s.save("A");
    expect((await stored()).sort()).toEqual([refused, later].sort());
    expect(hasParkedNotes("A")).toBe(false);
  });

  it("a note whose save failed is parked at once, and the next save that works lets it go", async () => {
    const { s, dir, edit, stored } = await opened();
    const noSpace = await noRoomForPages(dir);
    const refused = edit();
    await s.save("A");
    expect(parkedText("A")).toContain(refused); // the page can go now, with no other chance to keep it
    noSpace.mockRestore();
    await s.save("A");
    expect(await stored()).toEqual([refused]);
    expect(hasParkedNotes("A")).toBe(false);
  });

  it("the browser asks before the page goes only when neither store has a note", async () => {
    const page = new EventTarget();
    vi.stubGlobal("addEventListener", page.addEventListener.bind(page));
    const asks = () => !page.dispatchEvent(new Event("beforeunload", { cancelable: true }));
    const { s, dir, edit } = await opened({ isTemplate: (slug) => slug === "example" });
    expect(asks()).toBe(false); // all is stored
    const noSpace = await noRoomForPages(dir);
    edit();
    await s.save("A");
    expect(asks()).toBe(false); // the second store has it
    const parkingFull = vi.spyOn(localStorage, "setItem").mockImplementation(() => { throw new DOMException("full", "QuotaExceededError"); });
    edit();
    expect(asks()).toBe(true);

    setWriterGate(() => false);
    expect(asks()).toBe(true); // another tab took the role, and this note is still nowhere else
    setWriterGate(null);
    noSpace.mockRestore();
    await s.save("A");
    expect(asks()).toBe(false); // stored after all

    edit();
    s.forgetCurrent(); // another library took the place of this one
    expect(asks()).toBe(false);
    await s.open("A", { slug: "example", resolveAssets: async () => {} });
    edit();
    expect(asks()).toBe(false); // an example keeps nothing
    parkingFull.mockRestore();
    vi.unstubAllGlobals();
  });

  it("Try again after the author left the exhibit also lets go of its parked notes and tells the bound copy", async () => {
    const markExhibitDirty = vi.fn();
    const { s, dir, edit, stored } = await opened({ markExhibitDirty });
    const noSpace = await noRoomForPages(dir);
    const refused = edit();
    const other = await makeDir();
    h.openDir = async () => other;
    await s.open("A", { slug: "B", resolveAssets: async () => {} });
    expect(hasParkedNotes("A")).toBe(true); // a reload does not lose it either
    noSpace.mockRestore();
    expect(await retryFailedSaves()).toBe(true);
    expect(await stored()).toEqual([refused]);
    expect(hasParkedNotes("A")).toBe(false);
    expect(markExhibitDirty).toHaveBeenCalledWith("A");
  });

  it("restores a note whose own page was created and never filled", async () => {
    const { s, dir, edit, stored, restart } = await opened();
    const old = edit();
    await s.save("A");
    const cut = edit();
    s.parkPending();
    s.cancelPendingSave();
    // The browser creates the file before it fills it. The page closed in between.
    await (await (await (await dir.getDirectory("history")).getFile(`${cut}.json`, { create: true })).writable()).close();
    expect(await stored()).toEqual([old]);
    await restart();
    expect((await stored()).sort()).toEqual([old, cut].sort());
    expect(hasParkedNotes("A")).toBe(false);
  });

  it("leaves a damaged store alone and keeps the notes parked", async () => {
    const { s, dir, edit, stored, restart } = await opened();
    edit(); edit();
    await s.save("A");
    const history = await dir.getDirectory("history");
    let page = "";
    for await (const e of history.entries()) page = e.name;
    const w = await (await history.getFile(page)).writable();
    await w.write("{ torn");
    await w.close();
    const survivors = await stored();
    parkNotes("A", s.session.entries);
    await restart();
    expect(await stored()).toEqual(survivors);
    expect(hasParkedNotes("A")).toBe(true);
  });
});

describe("exhibit-session — leaving an exhibit writes only what is not stored yet", () => {
  /** `dir` over the same files. It counts the files written, and `hold` can stop a write before it starts. */
  function recorded(dir: FsDirectory, log: { files: number; hold?: Promise<void> }): FsDirectory {
    const file = (f: FsFile): FsFile => ({
      readable: () => f.readable(),
      getFile: () => f.getFile(),
      size: () => f.size(),
      writable: async () => { log.files += 1; await log.hold; return f.writable(); },
    });
    return {
      getDirectory: async (name, opts) => recorded(await dir.getDirectory(name, opts), log),
      getFile: async (name, opts) => file(await dir.getFile(name, opts)),
      remove: (name) => dir.remove(name),
      entries: () => dir.entries(),
    };
  }

  /** Exhibit A with one stored note, open and not edited. `changed` and `offered` are what the bound copy is told. */
  async function looking() {
    const dir = await makeDir();
    const before = new AnnotationSession(alice);
    before.createNote({ target: TARGET });
    await before.save(dir, { baseUrl: "/" });
    const log: { files: number; hold?: Promise<void> } = { files: 0 };
    const changed: string[] = [];
    let offered = 0;
    const other = await makeDir();
    h.openDir = async (slug) => (slug === "A" ? recorded(dir, log) : other);
    const s = createExhibitSession(makeDeps({ markExhibitDirty: (slug) => changed.push(slug), autosaveToFolder: () => { offered += 1; } }));
    await s.open("boot", { slug: "A", resolveAssets: async () => {} });
    const edit = () => { const id = s.session.createNote({ target: TARGET }); s.markDirty(); return id; };
    const stored = async () => (await readAnnotationsReport(dir, "working")).log.map((r) => r.logicalId);
    return { s, log, changed, offered: () => offered, edit, stored };
  }
  const openB = { slug: "B", resolveAssets: async () => {} };

  it("an exhibit that was only looked at writes no file and is not reported as changed", async () => {
    const { s, log, changed } = await looking();
    await s.save("A"); // to the overview, or to the library
    await s.open("A", openB); // to another exhibit
    expect(log.files).toBe(0);
    expect(changed).toEqual([]);
  });

  it("still offers the folder a write, because an earlier one can have failed", async () => {
    const { s, offered } = await looking();
    await s.save("A");
    expect(offered()).toBe(1);
  });

  it("a read-only tab that only looks shows no save error", async () => {
    const { s } = await looking();
    setWriterGate(() => false);
    await s.save("A");
    expect(saveStatus.error).toBeNull();
    s.session.createNote({ target: TARGET });
    await s.save("A"); // an edit there is still refused, and said
    expect(saveStatus.error).toMatch(/read-only/);
  });

  it("an edit is written and reported once, and not again on the next leave", async () => {
    const { s, log, changed, edit, stored } = await looking();
    const id = edit();
    await s.save("A");
    expect(await stored()).toContain(id);
    expect(changed).toEqual(["A"]);
    const written = log.files;
    await s.save("A");
    expect(log.files).toBe(written);
    expect(changed).toEqual(["A"]);
  });

  it("a note made while a save was running is stored on leaving", async () => {
    const { s, log, edit, stored } = await looking();
    edit();
    let release!: () => void;
    log.hold = new Promise<void>((r) => { release = r; });
    const running = s.save("A");
    await vi.waitFor(() => expect(log.files).toBeGreaterThan(0)); // the save has read the notes
    const late = edit();
    s.markDirty();
    release();
    await running; // it ends after the newer note
    expect(s.dirty).toBe(true); // which is not stored yet
    await s.open("A", openB);
    expect(await stored()).toHaveLength(3);
    expect(await stored()).toContain(late);
  });

  it("an Undo made while a save was running counts as not stored, and is stored on leaving", async () => {
    const { s, log, stored } = await looking();
    const wire = createUndoWire(() => s.session, () => {});
    const id = wire.createNote({ target: "https://x.test/canvas/c" });
    let release!: () => void;
    log.hold = new Promise<void>((r) => { release = r; });
    const running = s.save("A");
    await vi.waitFor(() => expect(log.files).toBeGreaterThan(0));
    wire.undo();
    release();
    await running;
    expect(s.dirty).toBe(true);
    await s.open("A", openB);
    expect((await stored()).filter((r) => r === id)).toHaveLength(2); // the note, and the version that takes it back
  });

  it("a save that failed is tried again on leaving", async () => {
    const { s, log, edit, stored } = await looking();
    const id = edit();
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    log.hold = Promise.reject(new Error("disk full"));
    await s.save("A");
    quiet.mockRestore();
    expect(await stored()).not.toContain(id);
    delete log.hold;
    await s.save("A");
    expect(await stored()).toContain(id);
  });
});
