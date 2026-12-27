// replaceProjectFrom × the exhibit session: the exhibit that was open must not reach the incoming library,
// and a replace that fails must not cost it a note. Both sides are real here, over one in-memory store.
// e2e/replace-library.spec.ts covers the App wiring between them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AnnotationSession, MemoryFilesystem, asClientId, readAnnotationsReport, type AnnotationLog, type FsDirectory, type W3CTarget } from "@render/core";
import { createExhibitSession } from "./exhibit-session.svelte.js";
import { createIngestFlows } from "./ingest-flows.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { hasParkedNotes, unparkNotes } from "./parked-notes.js";
import { enqueueSave, resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";

const h = vi.hoisted(() => ({
  root: null as unknown as FsDirectory,
  failReset: false,
  /** Runs when the replace opens a notes directory to write to; a throw is a failed write. */
  onOpenDir: null as null | (() => void),
  /** Clearing the old notes removes some files, then fails: a file that something has open cannot be removed. */
  failClear: false,
}));
const annotations = async (slug: string) => (await h.root.getDirectory(slug, { create: true })).getDirectory("annotations", { create: true });
vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitAnnotationsDir: async (slug: string) => { h.onOpenDir?.(); return annotations(slug); },
  clearExhibitAnnotations: async (slug: string) => {
    unparkNotes(slug);
    // An OPFS handle finds its directory by path, so an old one can still write after a clear. Emptying the
    // directory, not detaching it, keeps that true here.
    const dir = await annotations(slug);
    const names: string[] = [];
    for await (const entry of dir.entries()) names.push(entry.name);
    for (const name of names) await dir.remove(name);
    if (h.failClear) { h.failClear = false; throw new Error("file in use"); }
  },
  resetIdSchemeState: async () => { if (h.failReset) throw new Error("no access"); },
  migrateResidentStoreIds: async () => null,
}));

const alice = asClientId("alice");
const TARGET: W3CTarget = { type: "SpecificResource", source: "c", selector: { type: "FragmentSelector", value: "xywh=pixel:0,0,5,5" } };
const exhibit = { id: "ex-x", slug: "x", title: "X", objects: [] };

beforeEach(async () => {
  h.root = await new MemoryFilesystem().root();
  h.failReset = false;
  h.onOpenDir = null;
  h.failClear = false;
  resetSaveQueueForTests();
  stubLocalStorage();
});

/** Exhibit `x` open with one stored note and one that still waits for its save, and a library to open. */
async function setUp() {
  const mirrored: string[] = [];
  const sess = createExhibitSession({
    baseUrl: "/", author: () => alice, isTemplate: () => false, seedFor: () => null,
    autosaveToFolder: (slug) => void mirrored.push(slug), touchBinding: () => {},
  });
  await sess.open("", { slug: "x", resolveAssets: async () => {} });
  const stored = sess.session.createNote({ target: TARGET });
  await sess.save("x");
  mirrored.length = 0;
  const unsaved = sess.session.createNote({ target: TARGET });
  sess.markDirty();
  sess.scheduleSave("x");

  const incoming = new AnnotationSession(alice);
  const theirs = incoming.createNote({ target: TARGET });
  const loaded = { library: { id: "lib", exhibits: [exhibit] }, logs: { x: incoming.entries as AnnotationLog } } as never;
  const flows = createIngestFlows(replaceCtx({
    lib: { meta: { exhibits: [exhibit] }, setMeta: () => {}, persist: async () => true } as never,
    releaseExhibit: () => sess.releaseForReplace(),
    finishReplace: () => sess.forgetCurrent(), // as App does
  }));
  const inStore = async () => {
    const { log, corrupt } = await readAnnotationsReport(await annotations("x"), "working");
    return { ids: log.map((r) => r.logicalId).sort(), damaged: corrupt.length };
  };
  return { sess, stored, unsaved, theirs, mirrored, inStore, replace: () => flows.replaceProjectFrom(loaded) };
}

describe("replacing the library while an exhibit is open", () => {
  it("leaves only the incoming notes, also after the next exhibit opens", async () => {
    const { sess, theirs, inStore, replace, mirrored } = await setUp();
    await replace();
    expect(await inStore()).toEqual({ ids: [theirs], damaged: 0 });
    expect(sess.openSlug).toBeNull(); // an export must read the store, not the old session
    expect(mirrored).toEqual([]); // a mirror started here would copy a half-replaced library
    await sess.open("x", { slug: "x", resolveAssets: async () => {} });
    expect(await inStore()).toEqual({ ids: [theirs], damaged: 0 });
    expect(sess.session.notes().map((n) => n.logicalId)).toEqual([theirs]);
  });

  it("waits for a save that is already running, and parks none of its notes for the incoming exhibit", async () => {
    const { sess, theirs, inStore, replace } = await setUp();
    sess.parkPending(); // the page was hidden before the replace
    expect(hasParkedNotes("x")).toBe(true);
    const parkedDuring: boolean[] = [];
    h.onOpenDir = () => { sess.parkPending(); parkedDuring.push(hasParkedNotes("x")); }; // and again while it writes
    let finish!: () => void;
    void enqueueSave("ann:x", "Notes", () => new Promise<void>((r) => { finish = r; }));
    const running = sess.save("x"); // behind the slow write
    const replacing = replace();
    for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 0)); // a replace that does not wait is done by now
    finish();
    await Promise.all([running, replacing]);
    expect(await inStore()).toEqual({ ids: [theirs], damaged: 0 });
    expect(parkedDuring).toEqual([false]);
    expect(hasParkedNotes("x")).toBe(false);
  });

  it.each([
    ["the incoming notes cannot be written", "no space", () => { h.onOpenDir = () => { h.onOpenDir = null; throw new Error("no space"); }; }],
    ["the old notes cannot all be removed", "file in use", () => { h.failClear = true; }],
  ])("stores the open exhibit's notes again, unsaved one included, when %s", async (_when, message, breakIt) => {
    const { sess, stored, unsaved, inStore, replace } = await setUp();
    breakIt();
    await expect(replace()).rejects.toThrow(message);
    expect(await inStore()).toEqual({ ids: [stored, unsaved].sort(), damaged: 0 });
    expect(sess.openSlug).toBe("x");
    expect(sess.dirty).toBe(false);
  });

  it("keeps the waiting save when the replace fails before it touches any note", async () => {
    vi.useFakeTimers();
    try {
      const { sess, stored, unsaved, inStore, replace } = await setUp();
      h.failReset = true;
      await expect(replace()).rejects.toThrow("no access");
      expect(sess.openSlug).toBe("x"); // still open, so later edits are stored too
      await vi.runAllTimersAsync();
      expect((await inStore()).ids).toEqual([stored, unsaved].sort());
    } finally { vi.useRealTimers(); }
  });
});
