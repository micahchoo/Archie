// replaceProjectFrom × the exhibit session: the exhibit that is open stays in use until the new library is
// complete, and none of its notes may reach that library. The session, the queue and the store are real.
// e2e/replace-library.spec.ts covers the App wiring between them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnnotationSession, MemoryFilesystem, asClientId, readAnnotationsReport, type W3CTarget } from "@render/core";
import { createExhibitSession } from "./exhibit-session.svelte.js";
import { createIngestFlows } from "./ingest-flows.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { forgetLibraryForTests } from "./open-library.js";
import { enqueueSave, resetSaveQueueForTests, saveStatus } from "./save-queue.svelte.js";
import { openExhibitAnnotationsDir, saveLibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";

const alice = asClientId("alice");
const TARGET: W3CTarget = { type: "SpecificResource", source: "c", selector: { type: "FragmentSelector", value: "xywh=pixel:0,0,5,5" } };
const exhibit = { id: "ex-x", slug: "x", title: "X", objects: [] };
let on: (change: string) => void;

beforeEach(() => {
  on = () => {};
  resetSaveQueueForTests();
  forgetLibraryForTests();
  stubLocalStorage();
  stubStore(watchedFs(new MemoryFilesystem(), (c) => on(c)));
  for (const level of ["warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  return () => { vi.unstubAllGlobals(); vi.restoreAllMocks(); };
});

/** Exhibit `x` open with one stored note and one that still waits for its save, and a library to open. */
async function setUp() {
  await saveLibraryMeta({ exhibits: [exhibit] });
  const mirrored: string[] = [];
  const sess = createExhibitSession({
    baseUrl: "/", author: () => alice, isTemplate: () => false, seedFor: () => null,
    markExhibitDirty: (slug) => void mirrored.push(slug), autosaveToFolder: () => void mirrored.push("folder"), touchBinding: () => {},
  });
  const openX = (from: string) => sess.open(from, { slug: "x", resolveAssets: async () => {} });
  await openX("");
  const note = () => { const id = sess.session.createNote({ target: TARGET }); sess.markDirty(); sess.scheduleSave("x"); return id; };
  const stored = note();
  await sess.save("x");
  mirrored.length = 0;
  const unsaved = note();

  const incoming = new AnnotationSession(alice);
  const theirs = incoming.createNote({ target: TARGET });
  const loaded = { library: { id: "lib", exhibits: [exhibit] }, logs: { x: incoming.entries } } as never;
  const finish = vi.fn(() => sess.forgetCurrent()); // as App does
  const flows = createIngestFlows(replaceCtx({ lib: { meta: { exhibits: [exhibit] }, setMeta: () => {}, persist: async () => true } as never, finishReplace: finish }));
  const inStore = async () => {
    const { log, corrupt } = await readAnnotationsReport((await openExhibitAnnotationsDir("x"))!, "working");
    return { ids: log.map((r) => r.logicalId).sort(), damaged: corrupt.length };
  };
  return { sess, note, stored, unsaved, theirs, mirrored, finish, inStore, openX, replace: () => flows.replaceProjectFrom(loaded) };
}

describe("replacing the library while an exhibit is open", () => {
  it("leaves only the incoming notes, also after the next exhibit opens", async () => {
    const { sess, theirs, inStore, replace, mirrored, openX } = await setUp();
    await replace();
    expect(await inStore()).toEqual({ ids: [theirs], damaged: 0 });
    expect(sess.openSlug).toBeNull(); // an export must read the store, not the old session
    expect(mirrored).toEqual([]);
    await openX("x");
    expect(await inStore()).toEqual({ ids: [theirs], damaged: 0 });
    expect(sess.session.notes().map((n) => n.logicalId)).toEqual([theirs]);
  });

  it("waits for a save that already runs, and brings back none of the notes that were parked", async () => {
    const { sess, theirs, inStore, replace, finish, openX } = await setUp();
    let release!: () => void;
    void enqueueSave("ann:x", "Notes", () => new Promise<void>((r) => { release = r; }));
    const running = sess.save("x"); // behind the slow write
    const replacing = replace();
    for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0)); // a replace that does not wait is done by now
    expect(finish).not.toHaveBeenCalled();
    sess.parkPending(); // the page is hidden before the change-over
    release();
    await Promise.all([running, replacing]);
    await openX("x");
    expect(await inStore()).toEqual({ ids: [theirs], damaged: 0 });
    expect(sess.session.notes().map((n) => n.logicalId)).toEqual([theirs]);
  });

  it("when it fails, the exhibit is still open, with the edits that were made while it ran", async () => {
    const { sess, note, stored, unsaved, inStore, replace, openX } = await setUp();
    let during: string | undefined;
    on = (c) => {
      if (!c.endsWith("library.json") || !c.includes("/lib-")) return;
      during ??= note();
      throw new DOMException("full", "QuotaExceededError");
    };
    await expect(replace()).rejects.toThrow(/not enough space/);
    on = () => {};
    expect(sess.openSlug).toBe("x");
    expect(sess.dirty).toBe(true); // its save still waits, as if nothing had happened
    await sess.save("x");
    expect(await inStore()).toEqual({ ids: [stored, unsaved, during!].sort(), damaged: 0 });
    expect(saveStatus.error).toBeNull();
    await openX("x");
    expect(sess.session.notes()).toHaveLength(3);
  });
});
