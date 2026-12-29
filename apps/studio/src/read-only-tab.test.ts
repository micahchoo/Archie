// A tab without the writer role must leave the store as it found it, whatever a person does in it. The
// real store modules run here over an in-memory OPFS.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AnnotationSession, asClientId, loadLibrary, type W3CTarget } from "@render/core";
import { teardownAndRemoveExhibits } from "./exhibit-teardown.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { createIngestFlows } from "./ingest-flows.js";
import { parkNotes } from "./parked-notes.js";
import { ReadOnlyTabError, enqueueSave, resetSaveQueueForTests, saveStatus, setWriterGate } from "./save-queue.svelte.js";
import { clearExhibitAnnotations, clearExhibitStructure, openExhibitAnnotationsDir, saveLibraryMeta, savePendingNotes, type ExhibitMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";

const TARGET = { type: "SpecificResource", source: "https://x/ex-a.o0" } as unknown as W3CTarget;
const EXHIBITS = [{ id: "ex-a", slug: "a", title: "A", objects: [] }] as unknown as ExhibitMeta[];
let opfs: ReturnType<typeof stubOpfs>;
let parked: Map<string, string>;

beforeEach(async () => {
  opfs = stubOpfs();
  parked = stubLocalStorage();
  const session = new AnnotationSession(asClientId("alice"));
  session.createNote({ target: TARGET });
  await saveLibraryMeta({ exhibits: EXHIBITS });
  await session.save((await openExhibitAnnotationsDir("a"))!, { baseUrl: "/" });
  session.createNote({ target: TARGET });
  parkNotes("a", session.entries);
});
afterEach(() => { resetSaveQueueForTests(); vi.unstubAllGlobals(); });

it("deleting an exhibit or opening a library is refused before it takes a note", async () => {
  const before = [opfs.dump(), JSON.stringify([...parked])];
  setWriterGate(() => false);
  const forgetCurrentSession = vi.fn();
  await expect(teardownAndRemoveExhibits({
    keepLogs: async () => async () => {},
    currentSlug: "a", forgetCurrentSession, forgetStructure: () => {}, clearStructure: clearExhibitStructure,
    clearAnnotations: clearExhibitAnnotations, removeMeta: async () => {}, revokeAssets: () => {},
  }, ["a"])).rejects.toThrow(ReadOnlyTabError);
  const flows = createIngestFlows(replaceCtx({ lib: { meta: { exhibits: EXHIBITS }, setMeta: () => {}, persist: async () => {} } as never }));
  const incoming = { library: { exhibits: EXHIBITS }, logs: {} } as unknown as Awaited<ReturnType<typeof loadLibrary>>;
  await expect(flows.replaceProjectFrom(incoming)).rejects.toThrow(ReadOnlyTabError);
  await expect(clearExhibitAnnotations("a")).rejects.toThrow(ReadOnlyTabError);
  expect([opfs.dump(), JSON.stringify([...parked])]).toEqual(before);
  expect(forgetCurrentSession).not.toHaveBeenCalled(); // the exhibit on screen stays usable
});

it("a save that was queued or half-way when the role was lost changes nothing", async () => {
  const before = opfs.dump();
  let writer = true;
  setWriterGate(() => writer);
  const dir = (await openExhibitAnnotationsDir("a"))!;
  const [page] = (await AnnotationSession.load(dir, asClientId("alice"))).entries;
  const open = await (await (await dir.getDirectory("history")).getFile(`${page!.logicalId}.json`)).writable();
  await open.write("{}");
  const queued = enqueueSave("pending", "Pending notes", () => savePendingNotes({ a: [] }));
  writer = false;
  await expect(open.close()).rejects.toThrow(ReadOnlyTabError);
  expect(await queued).toBe(false);
  expect(opfs.dump()).toBe(before);
  expect(saveStatus.error).toMatch(/^This tab is read-only/); // not "couldn't be stored, try again"
});
