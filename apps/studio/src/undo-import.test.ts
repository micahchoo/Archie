// Undo import removes files for good. The store, the save queue and the library are real, over memory.
import { AnnotationSession, MemoryFilesystem, asClientId, collectFiles } from "@render/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLibraryStore } from "./library-meta.svelte.js";
import { forgetLibraryForTests, openedLibrary } from "./open-library.js";
import { enqueueSave, resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { loadLibraryMeta, openExhibitAnnotationsDir, saveAssetFile, savePendingNotes, saveOriginalFile, saveThumbFile, type ExhibitMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";
import { rememberImport, undoImport } from "./undo-import.js";

let disk: MemoryFilesystem;
let on: (change: string) => void;
const stored = async (slug: string) => Object.keys(await collectFiles(await disk.root())).flatMap((path) => path.split(`exhibits/${slug}/`)[1] ?? []).sort();
const listed = async () => (await loadLibraryMeta())!.exhibits.map((e) => e.slug);
const bytes = new Blob(["x"]);

const box = (slug: string): ExhibitMeta => ({ id: `ex-${slug}`, slug, title: slug, objects: [
  { id: `${slug}-o`, source: `/assets/${slug}-o-scan.jpg`, label: "scan", width: 4, height: 3, thumbnail: `/assets-thumb/${slug}-o-scan.jpg`, provenance: { exifOrientation: 6, transform: "rotate(90)", originalName: `${slug}-o-raw.jpg` } },
] } as unknown as ExhibitMeta);

/** A library with one exhibit of the person, and the two that an import has just made. */
async function imported() {
  const lib = createLibraryStore({ title: "Mine", exhibits: [{ id: "ex-own", slug: "own", title: "Own", objects: [] }] });
  await lib.persist();
  for (const slug of ["box-1", "box-2"]) {
    await saveOriginalFile(slug, `${slug}-o-raw.jpg`, bytes);
    await saveAssetFile(slug, `${slug}-o-scan.jpg`, bytes);
    await saveThumbFile(slug, `${slug}-o-scan.jpg`, bytes);
    await lib.addExhibit(box(slug));
  }
  rememberImport(lib.meta.exhibits, ["box-1", "box-2"]);
  const undo = () => undoImport(["box-1", "box-2"], { exhibits: () => lib.meta.exhibits, openExhibit: () => null, remove: (slugs) => lib.removeExhibits(slugs) });
  return { lib, undo };
}

beforeEach(() => {
  vi.restoreAllMocks();
  disk = new MemoryFilesystem();
  on = () => {};
  stubLocalStorage();
  resetSaveQueueForTests();
  forgetLibraryForTests();
  stubStore(watchedFs(disk, (change) => on(change)));
});

describe("Undo import", () => {
  it("takes the exhibits and all their files", async () => {
    const { undo } = await imported();
    expect(await undo()).toEqual([]);
    expect(await listed()).toEqual(["own"]);
    expect([await stored("box-1"), await stored("box-2")]).toEqual([[], []]);
  });

  it("removes no file when the new list cannot be stored, because the old one still names them", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { undo } = await imported();
    on = (change) => { if (change.includes("library.json")) throw new DOMException("full", "QuotaExceededError"); };
    await undo();
    on = () => {};
    expect(await listed()).toEqual(["own", "box-1", "box-2"]);
    expect(await stored("box-1")).toHaveLength(3);
  });

  it.each<[string, (lib: Awaited<ReturnType<typeof imported>>["lib"]) => unknown]>([
    ["a new name", (lib) => lib.patchExhibit("box-1", { title: "Harbour" })],
    ["a change of the details", (lib) => lib.patchExhibits(new Map([["box-1", { rights: "http://creativecommons.org/publicdomain/zero/1.0/" }]]))],
    ["a tag on an item", (lib) => lib.patchObjects("box-1", new Map([["box-1-o", { metadata: [{ property: "dcterms:subject", value: "boats" }] }]]))],
    ["one more item", (lib) => lib.appendObject("box-1", { id: "new", source: "https://x/a.jpg", label: "a" } as never)],
    ["a note that another page or a friend's file brought", async () => {
      const notes = new AnnotationSession(asClientId("ada"));
      notes.createNote({ target: "https://x/canvas", body: [{ type: "TextualBody", value: "Mine", purpose: "commenting" }] });
      await notes.save((await openExhibitAnnotationsDir("box-1"))!, { baseUrl: "https://x/" });
    }],
    ["a note that waits for a place", () => savePendingNotes({ "box-1": [{ text: "Mine" }] } as never)],
  ])("leaves an exhibit whole after %s, and says which", async (_what, change) => {
    const { lib, undo } = await imported();
    await change(lib);
    const before = await stored("box-1");
    expect((await undo()).map((e) => e.slug)).toEqual(["box-1"]);
    await lib.persist();
    expect(await listed()).toEqual(["own", "box-1"]);
    expect(await stored("box-1")).toEqual(before);
    expect(await stored("box-2")).toEqual([]);
  });

  it("leaves a file that Archie did not make", async () => {
    const { undo } = await imported();
    await saveAssetFile("box-1", "box-1-o-scan copy.jpg", bytes);
    await undo();
    expect(await listed()).toEqual(["own"]);
    expect(await stored("box-1")).toEqual(["assets/box-1-o-scan copy.jpg"]);
  });

  it("waits for a file that is still being written, so nothing lands after it", async () => {
    const { undo } = await imported();
    let go = () => {};
    const held = new Promise<void>((done) => (go = done));
    const last = enqueueSave("assets:box-1", "Media", async () => { await held; await saveAssetFile("box-1", "box-1-o-scan.jpg", bytes); });
    const done = undo();
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
    go();
    await last;
    await done;
    expect(await stored("box-1")).toEqual([]);
  });

  it("does nothing in a tab that lost the writer role, and nothing to a library that was opened meanwhile", async () => {
    const { undo } = await imported();
    setWriterGate(() => false);
    await expect(undo()).rejects.toThrow("read-only");
    setWriterGate(null);
    expect(await stored("box-1")).toHaveLength(3);
    const last = enqueueSave("assets:box-1", "Media", async () => { openedLibrary("another"); });
    await undo();
    await last;
    expect(await stored("box-1")).toHaveLength(3);
  });
});
