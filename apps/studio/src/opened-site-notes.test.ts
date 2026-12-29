// The notes of a website that was opened in Studio: how they are stored and shown. The store,
// the start, the ingest flow and the exhibit session are real, over memory.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  AnnotationSession, MemoryFilesystem, asClientId, asExhibitId, asLibraryId, asObjectId, loadLibrary, publishLibrary, readAnnotationsReport,
  type AnnotationLog, type Library,
} from "@render/core";
import { loadAllLogs } from "./all-logs.js";
import { loadLastBinding, saveLastBinding } from "./binding.js";
import { createExhibitSession } from "./exhibit-session.svelte.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { createIngestFlows } from "./ingest-flows.js";
import { bootLibrary } from "./library-boot.js";
import { forgetLibraryForTests } from "./open-library.js";
import { parkNotes, restoreParkedNotes } from "./parked-notes.js";
import { resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { loadLibraryMeta, openExhibitAnnotationsDir } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";
import { examplesOf } from "./stub-examples.js";

const SITE = "https://mill.example/lib/", HERE = "https://archie.demo/", ITEM = "ex-mill.o1";
const ann = asClientId("ann");
const exhibit = { id: "ex-mill", slug: "mill", title: "Mill", objects: [{ id: ITEM, source: "/assets/m.png", label: "m", width: 4, height: 4 }] };
let opfs: ReturnType<typeof stubOpfs>;
beforeEach(() => { opfs = stubOpfs(); stubLocalStorage(); forgetLibraryForTests(); });
afterEach(() => { resetSaveQueueForTests(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const targets = (log: AnnotationLog) => log.map((r) => (typeof r.target === "string" ? r.target : r.target.source));
const stored = async () => (await readAnnotationsReport((await openExhibitAnnotationsDir("mill"))!, "working")).log;
const boot = () => bootLibrary({ examples: examplesOf(), install: () => {}, persist: async () => {} });
const noteAt = (base: string) => { const s = new AnnotationSession(ann); s.editNote(s.createNote({ target: `${base}mill/canvas/${ITEM}` }), { body: { type: "TextualBody", value: "wheel" } }); return s; };

/** What an earlier Archie stored when it opened a website. */
async function openedBefore(): Promise<AnnotationLog> {
  opfs.put("archie-demo-project/library.json", JSON.stringify({ exhibits: [exhibit] }));
  opfs.put("archie-demo-project/id-scheme.json", '{"idScheme":2}');
  await noteAt(SITE).save((await openExhibitAnnotationsDir("mill"))!, { baseUrl: HERE });
  return stored();
}
async function shown(): Promise<AnnotationLog[]> {
  const sess = createExhibitSession({ baseUrl: HERE, author: () => ann, isTemplate: () => false, seedFor: () => null, markExhibitDirty: () => {}, autosaveToFolder: () => {}, touchBinding: () => {} });
  await sess.open("", { slug: "mill", objects: exhibit.objects, resolveAssets: async () => {} });
  const { byId } = await loadAllLogs({ exhibits: (await loadLibraryMeta())!.exhibits, author: ann, openSession: () => null, openDir: openExhibitAnnotationsDir });
  return [sess.session.entries, byId["ex-mill"]!];
}

it("a website without its history files is stored with its notes where Studio looks for them", async () => {
  const site = new MemoryFilesystem();
  const library: Library = { id: asLibraryId("l"), title: "L", exhibits: [{ ...exhibit, id: asExhibitId("mill"), objects: [{ ...exhibit.objects[0]!, id: asObjectId(ITEM), source: "https://pictures.example/m.png" }] }] };
  await publishLibrary(site, library, () => noteAt(HERE).entries, { baseUrl: SITE });
  await (await (await site.root()).getDirectory("mill")).remove("annotations");
  const loaded = await loadLibrary(site);
  expect(targets(loaded.logs["mill"]!)).toEqual([`${SITE}mill/canvas/${ITEM}`]);
  expect(await createIngestFlows(replaceCtx()).replaceProjectFrom(loaded, site)).toEqual({ missing: [] });
  expect(targets(await stored())).toEqual([`${HERE}mill/canvas/${ITEM}`]);
});

it("the next start repairs a library that was opened before, and that is no edit: a linked folder stays as it was", async () => {
  const before = await openedBefore(), bound = { kind: "folder", name: "Mill", handleKey: "k", saved: true } as const;
  saveLastBinding(bound);
  expect(await boot()).toBeNull();
  expect(await stored()).toEqual(before.map((r) => ({ ...r, target: `${HERE}mill/canvas/${ITEM}` })));
  expect(loadLastBinding()).toEqual(bound); // or one Save would write over what another computer stored there
});

it("a full disk does not keep Studio closed: the notes show, and a later start repairs them", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const before = await openedBefore();
  opfs.full(true);
  for (let start = 0; start < 2; start++) {
    expect(await boot()).toBeNull();
    for (const log of await shown()) expect(targets(log)).toEqual(Array(2).fill(`${HERE}mill/canvas/${ITEM}`));
    expect(await stored()).toEqual(before);
    expect(opfs.dump()).not.toContain("pre-migration"); // a copy that did not fit would take the last space
  }
  opfs.full(false);
  expect(await boot()).toBeNull();
  expect(targets(await stored())).toEqual(Array(2).fill(`${HERE}mill/canvas/${ITEM}`));
});

it("a full disk does not keep Studio closed when there is only the mark to write", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  opfs.put("archie-demo-project/library.json", JSON.stringify({ exhibits: [exhibit] }));
  opfs.put("archie-demo-project/id-scheme.json", '{"idScheme":2}');
  const before = opfs.dump();
  opfs.full(true);
  expect(await boot()).toBeNull();
  expect(opfs.dump()).toBe(before);
});

it("a full disk still stops a library whose item ids are old: half of them changed would part notes from items", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  opfs.put("archie-demo-project/library.json", JSON.stringify({ exhibits: [{ ...exhibit, objects: [{ ...exhibit.objects[0], id: "o1" }] }] }));
  opfs.full(true);
  const said = await boot();
  for (const words of ["no space left", "Your library is safe", "Free some space", "reload"]) expect(said).toContain(words);
});

it("a full disk does not keep a library closed that this Archie made and never opened again: it has no old id", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  opfs.put("archie-demo-project/library.json", JSON.stringify({ exhibits: [exhibit] }));
  opfs.full(true);
  expect(await boot()).toBeNull();
});

it("a tab that only reads shows the notes on their item, and changes no byte", async () => {
  await openedBefore();
  setWriterGate(() => false);
  const before = opfs.dump();
  await boot();
  for (const log of await shown()) expect(targets(log)).toEqual(Array(2).fill(`${HERE}mill/canvas/${ITEM}`));
  expect(opfs.dump()).toBe(before);
});

it("a version that a closing page parked at the old address comes back at the new one, once", async () => {
  const before = await openedBefore();
  const s = new AnnotationSession(ann, before);
  s.editNote(before[0]!.logicalId, { body: { type: "TextualBody", value: "water wheel" } });
  parkNotes("mill", s.entries);
  await boot();
  await restoreParkedNotes("mill", (await openExhibitAnnotationsDir("mill"))!, () => ann, HERE, exhibit.objects);
  const now = await stored();
  expect(targets(now)).toEqual(Array(3).fill(`${HERE}mill/canvas/${ITEM}`));
  expect(new Set(now.map((r) => r.rev)).size).toBe(3);
});
