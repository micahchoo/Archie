// A join of two libraries over the real store, save queue and library, in memory. The first test is the proof of the way it
// is stored (ADR-0032): a page that stops after any single write leaves the library as it was, or all of the join.
import {
  AnnotationSession, MemoryFilesystem, WORKING_IRI_BASE as BASE, appendEditSection, appendNewSection, asClientId, asExhibitId, canvasIdFor, loadLibrary, openArchieLibrary, projectHeads, publishLibrary, writeAnnotations, readStructureReport, sectionKey, workingToLibrary, writeStructure,
  type AnnotationLog, type FsDirectory, type ZipFilesystem,
} from "@render/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as binding from "./zip-save.js";
import { joinLibrary, previewJoin, undoJoin, isAsJoined, type Incoming, type Joined } from "./join-store.js";
import { bootLibrary } from "./library-boot.js";
import { createLibraryStore } from "./library-meta.svelte.js";
import type { OpenLibrary } from "./move-content.js";
import { forgetLibraryForTests } from "./open-library.js";
import { resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { saveStoppedJoin } from "./stopped-join-copy.js";
import { finishJoin } from "./stopped-join.js";
import { loadLibraryMeta, openExhibitAnnotationsDir, openExhibitStructureDir, saveAssetFile, savePendingNotes, saveOriginalFile, saveThumbFile, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";
import { examplesOf } from "./stub-examples.js";

const ada = asClientId("ada"), bo = asClientId("bo");
let disk: MemoryFilesystem, kept: Map<string, string>;
let on: (change: string) => void;
function newPage(): void { resetSaveQueueForTests(); forgetLibraryForTests(); on = () => {}; }
function newDisk(): void { disk = new MemoryFilesystem(); kept = stubLocalStorage(); newPage(); stubStore(watchedFs(disk, (change) => on(change))); }
beforeEach(() => { vi.restoreAllMocks(); newDisk(); });

const words = (value: string) => [{ type: "TextualBody" as const, value, purpose: "commenting" as const }];
const on1 = (slug: string, item: string, base = BASE) => ({ type: "SpecificResource" as const, source: canvasIdFor(base, slug, item), selector: { type: "FragmentSelector" as const, value: "xywh=pixel:1,2,3,4" } });
type Item = ExhibitMeta["objects"][number];
const item = (id: string, more: Partial<Item> = {}): Item => ({ id, source: `/assets/${id}-scan.jpg`, thumbnail: `/assets-thumb/${id}-scan.jpg`, label: `Item ${id}`, width: 4, height: 3, ...more });
const KEY = sectionKey(asExhibitId("ex-letters"), "s1");

const open = (lib: ReturnType<typeof createLibraryStore>, by = ada): OpenLibrary => ({ close: async () => true, now: () => lib.meta, show: (meta) => lib.setMeta(meta), author: () => by });
const session = async (slug: string, by = ada) => AnnotationSession.load((await openExhibitAnnotationsDir(slug))!, () => by);
const keep = async (slug: string, s: AnnotationSession) => s.save((await openExhibitAnnotationsDir(slug))!, { baseUrl: BASE });
async function store(slug: string, ...items: Item[]) {
  for (const o of items) {
    await saveAssetFile(slug, o.source.slice(8), new Blob([`master ${o.id}`]));
    await saveThumbFile(slug, o.source.slice(8), new Blob([`thumb ${o.id}`]));
    if (o.originalName) await saveOriginalFile(slug, o.originalName, new Blob([`raw ${o.id}`]));
  }
}
/** One library, that both people have. */
async function first() {
  const meta: LibraryMeta = { title: "Mill", exhibits: [
    { id: "ex-letters", slug: "letters", title: "Letters", objects: [item("one"), item("two")], sections: [{ id: "s1", title: "Start", objectId: "one", prose: "p" }] },
    { id: "ex-atlas", slug: "atlas", title: "Atlas", objects: [item("map")] },
  ] };
  const lib = createLibraryStore(meta);
  await lib.persist();
  await store("letters", item("one"), item("two"));
  await store("atlas", item("map"));
  const s = await session("letters");
  for (const [id, text] of [["one", "first"], ["one", "second"], ["two", "third"]] as const) s.createNote({ target: on1("letters", id), body: words(text) });
  await keep("letters", s);
  await writeStructure((await openExhibitStructureDir("letters"))!, "working", appendNewSection([], { key: KEY, order: "m", objectId: "one", title: "Start", prose: "p", lastEditor: ada, now: 1 }).log);
  return lib;
}
/** What the colleague does, and the file that comes of it. */
async function colleague(lib: ReturnType<typeof createLibraryStore>, more: Partial<Item> = {}): Promise<Incoming> {
  const s = await session("letters", bo);
  s.editNote(s.notes().find((n) => JSON.stringify(n.body).includes("first"))!.logicalId, { body: words("first, by Bo") });
  s.createNote({ target: on1("letters", "new"), body: words("on the new one") });
  await keep("letters", s);
  const added = item("new", { originalName: "raw-new.jpg", ...more });
  await store("letters", added);
  await store("maps", item("plan"));
  const history = (await readStructureReport((await openExhibitStructureDir("letters"))!, "working", asExhibitId("ex-letters"))).log;
  await writeStructure((await openExhibitStructureDir("letters"))!, "working", appendEditSection(history, KEY, { title: "Bo's start", lastEditor: bo, now: 2 }).log);
  lib.setMeta({ ...lib.meta, exhibits: [
    { ...lib.meta.exhibits[0]!, objects: [{ ...item("one"), summary: "By Bo" }, item("two"), added], sections: [{ id: "s1", title: "Bo's start", objectId: "one", prose: "p" }] },
    lib.meta.exhibits[1]!,
    { id: "ex-maps", slug: "maps", title: "Maps", objects: [item("plan")] },
  ] });
  await lib.persist();
  const m = await session("maps", bo);
  m.createNote({ target: on1("maps", "plan"), body: words("a plan") });
  await keep("maps", m);
  return asFile(lib.meta);
}
async function asFile(meta: LibraryMeta, base = BASE): Promise<Incoming> {
  const file = new MemoryFilesystem({ keepBlobs: true }), logs = Object.fromEntries(await Promise.all(meta.exhibits.map(async (e) => [e.id, (await session(e.slug)).entries] as const)));
  const dir = async (slug: string, sub: string, name: string) => (await (await (await (await (await (await disk.root()).getDirectory("archie-demo-project")).getDirectory("exhibits")).getDirectory(slug)).getDirectory(sub)).getFile(name)).getFile();
  await publishLibrary(file, workingToLibrary(meta), (id) => logs[id]!, {
    baseUrl: base, getAsset: (slug, name) => dir(slug, "assets", name), getThumbnail: (slug, name) => dir(slug, "assets-thumb", name).catch(() => null), getOriginal: (slug, name) => dir(slug, "assets-original", name).catch(() => null),
    getStructure: async (id, slug) => (await readStructureReport((await openExhibitStructureDir(slug))!, "working", asExhibitId(id))).log,
  });
  return { loaded: await loadLibrary(file), fs: file };
}
async function filesIn(dir: FsDirectory, at = "", all: Record<string, string> = {}): Promise<Record<string, string>> {
  for await (const { name, kind } of dir.entries()) {
    if (kind === "directory") await filesIn(await dir.getDirectory(name), `${at}${name}/`, all);
    else all[at + name] = new TextDecoder().decode(await (await dir.getFile(name)).readable());
  }
  return all;
}
const stored = async () => filesIn(await disk.root());
async function restore(files: Record<string, string>) {
  newDisk();
  for (const [path, content] of Object.entries(files)) {
    const parts = path.split("/"), name = parts.pop()!;
    let dir: FsDirectory = await disk.root();
    for (const part of parts) dir = await dir.getDirectory(part, { create: true });
    const w = await (await dir.getFile(name, { create: true })).writable();
    await w.write(content); await w.close();
  }
  return createLibraryStore((await loadLibraryMeta())!);
}
const free = () => false;
/** Both have the same, but the colleague corrected the titles. */
async function titles() {
  const lib = await first(), mine = lib.meta, own = await stored();
  lib.setMeta({ ...mine, exhibits: mine.exhibits.map((e) => ({ ...e, objects: e.objects.map((o, i) => (e.slug === "letters" ? { ...o, label: `By Bo, ${1916 + i}` } : o)) })) });
  const file = await asFile(lib.meta);
  return { file, lib: await restore(own) };
}
it("a detail that the person takes from the colleague is in the store, and the Undo takes it back exactly", async () => {
  const { lib, file } = await titles();
  const before = await stored(), { differs, changes } = await previewJoin(file, lib.meta, () => ada, free);
  expect([changes, differs.map((d) => [d.mine, d.theirs])]).toEqual([false, [["Item one", "By Bo, 1916"], ["Item two", "By Bo, 1917"]]]);
  const joined = await joinLibrary(file, open(lib), free, new Set([differs[1]!.key]));
  expect((await loadLibraryMeta())!.exhibits[0]!.objects.map((o) => o.label)).toEqual(["Item one", "By Bo, 1917"]);
  await undoJoin(joined, open(lib));
  expect(await stored()).toEqual(before);
});
const said = async (slug: string) => (await session(slug)).notes().map((n) => (n.body as { value: string }[])[0]!.value).sort();
const notesOf = async (slug: string): Promise<AnnotationLog> => (await session(slug)).entries;

/** Ada's library with work of her own since, and Bo's file. */
async function both(more: Partial<Item> = {}) {
  const lib = await first(), copy = await stored();
  const file = await colleague(lib, more);
  const mine = await restore(copy), s = await session("letters");
  s.editNote(s.notes().find((n) => JSON.stringify(n.body).includes("second"))!.logicalId, { body: words("second, by Ada") });
  await keep("letters", s);
  return { lib: mine, file };
}

describe("a page that stops after any single write", () => {
  it.each([["the join", null], ["its Undo", null], ["the join", ""], ["its Undo", ""]] as const)("%s, with an old list of notes: %j: the next start has the library as it was, or all of it", async (which, old) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { lib, file } = await both();
    if (old !== null) await (await (await (await openExhibitAnnotationsDir("letters"))!.getFile("heads.json", { create: true })).writable()).close(); // an older Archie left it empty
    let act: () => Promise<unknown>, joined: Joined | null = null, now = lib;
    if (which === "its Undo") joined = await joinLibrary(file, open(lib), free);
    act = () => (joined ? undoJoin(joined, open(now)) : joinLibrary(file, open(now), free));
    const image = await stored();
    const stopAfter = (n: number) => { let made = 0; const seen: string[] = []; on = (change) => { if (++made > n) throw new Error("the page is gone"); seen.push(change); }; return seen; };
    const all = stopAfter(Infinity);
    await act();
    const after = await stored(), writes = all.length;
    expect(writes).toBeGreaterThan(15);
    expect(after).not.toEqual(image);
    const ends = { old: 0, new: 0 };
    for (let n = 0; n < writes; n++) {
      now = await restore(image);
      if (joined) now.setMeta(joined.after.library);
      const seen = stopAfter(n);
      await act().catch(() => {});
      for (let m = 0; ; m++) { // the next start stops too, after each of its own writes in turn
        newPage();
        stopAfter(m);
        if (await finishJoin().then(() => true, () => false)) break;
      }
      const counts = seen.some((change) => change.startsWith("fill") && change.endsWith("/joining.json"));
      expect(await stored(), `after ${n} writes, the last one: ${seen.at(-1)}`).toEqual(counts ? after : image);
      ends[counts ? "new" : "old"] += 1;
    }
    expect(ends.old).toBeGreaterThan(which === "the join" ? 5 : 0);
    expect(ends.new).toBeGreaterThan(5);
  }, 120_000);

  it("a start that can't end it opens nothing, because its session would lose a part", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { lib, file } = await both();
    let counts = false;
    on = (change) => { if (counts) throw new Error("the page is gone"); counts = change.startsWith("fill") && change.endsWith("/joining.json"); };
    await joinLibrary(file, open(lib), free).catch(() => {});
    const installed = vi.fn(), start = () => bootLibrary({ examples: examplesOf(), install: installed, persist: async () => {}, moved: (end) => { ended = end; } });
    let ended: unknown = null;
    newPage();
    on = () => { throw new DOMException("full", "QuotaExceededError"); };
    expect(await start()).toEqual({ stoppedJoin: true, message: expect.stringMatching(/couldn't finish it now\. Nothing is lost\./) });
    expect(installed).not.toHaveBeenCalled();
    // Until then the person can have all of it as a file, also what the stores do not have yet.
    let saved: ZipFilesystem | null = null;
    vi.spyOn(binding, "supportsStreamingZipSave").mockReturnValue(false);
    vi.spyOn(binding, "saveZipToDisk").mockImplementation(async (zip, name) => { saved = zip; return { name }; });
    const stopped = await stored();
    expect(await saveStoppedJoin()).toBe("mill.archie.zip");
    const opened = await loadLibrary(await openArchieLibrary(new File([saved!.toZip() as BlobPart], "x.archie.zip")));
    expect(opened.library.exhibits.map((e) => [e.slug, e.objects.length])).toEqual([["letters", 3], ["atlas", 1], ["maps", 1]]);
    expect(projectHeads(opened.logs.letters!).map((n) => (n.body as { value: string }[])[0]!.value).sort()).toEqual(["first, by Bo", "on the new one", "second, by Ada", "third"]);
    expect(opened.library.exhibits[0]!.sections![0]!.title).toBe("Bo's start");
    expect(await stored()).toEqual(stopped);
    newPage();
    expect(await start()).toBeNull();
    expect(ended).toMatchObject({ changed: ["letters", "maps"], filled: ["letters", "maps"] });
    expect(installed.mock.calls[0]![0].exhibits).toHaveLength(3);
    expect(await said("letters")).toEqual(["first, by Bo", "on the new one", "second, by Ada", "third"]);
  });
});

describe("the joined library", () => {
  it("has the work of both, and the files of what came", async () => {
    const { lib, file } = await both(), before = await stored(), written: string[] = [];
    on = (change) => { if (change.startsWith("fill")) written.push(change); };
    const joined = await joinLibrary(file, open(lib), free);
    expect(await said("letters")).toEqual(["first, by Bo", "on the new one", "second, by Ada", "third"]);
    expect(await said("maps")).toEqual(["a plan"]);
    expect(lib.meta).toEqual(await loadLibraryMeta());
    expect(lib.meta.exhibits.map((e) => [e.slug, e.objects.map((o) => o.id), e.sections?.[0]?.title])).toEqual([["letters", ["one", "two", "new"], "Bo's start"], ["atlas", ["map"], undefined], ["maps", ["plan"], undefined]]);
    const files = await stored(), at = (path: string) => files[`archie-demo-project/exhibits/${path}`];
    expect([at("letters/assets/new-scan.jpg"), at("letters/assets-thumb/new-scan.jpg"), at("letters/assets-original/raw-new.jpg"), at("maps/assets/plan-scan.jpg")]).toEqual(["master new", "thumb new", "raw new", "master plan"]);
    expect(written.filter((w) => w.includes("/assets")).length).toBe(5); // and no picture that is here already
    expect(written.filter((w) => w.includes("atlas"))).toEqual([]);
    for (const [path, content] of Object.entries(before)) if (path.includes("/assets")) expect(files[path]).toBe(content);
    expect(joined).toMatchObject({ changed: ["letters", "maps"], filled: ["letters", "maps"], left: [], missing: [] });
    expect(joined.plan.filled).toEqual([{ title: "Item one", exhibit: "letters", item: "one", fields: ["description"] }]);
    expect(Object.keys(files).filter((p) => p.includes("joining"))).toEqual([]);
    await expect(joinLibrary(file, open(lib), free)).rejects.toThrow("Everything in that library is here already.");
  });

  it("the question says the same and writes nothing", async () => {
    const { lib, file } = await both(), before = await stored();
    const plan = await previewJoin(file, lib.meta, () => ada, free);
    expect(await stored()).toEqual(before);
    expect(plan).toEqual((await joinLibrary(file, open(lib), free)).plan);
  });

  it("a file whose name is taken gets another one, and the one that is here stays", async () => {
    const { lib, file } = await both();
    await saveAssetFile("letters", "new-scan.jpg", new Blob(["of an item that was removed"]));
    const before = await stored(), joined = await joinLibrary(file, open(lib), free);
    expect(lib.meta.exhibits[0]!.objects[2]).toMatchObject({ source: "/assets/new-new-scan.jpg", thumbnail: "/assets-thumb/new-new-scan.jpg", originalName: "new-raw-new.jpg" });
    const files = await stored(), at = (name: string) => files[`archie-demo-project/exhibits/letters/assets/${name}`];
    expect([at("new-scan.jpg"), at("new-new-scan.jpg")]).toEqual(["of an item that was removed", "master new"]);
    await undoJoin(joined, open(lib));
    expect(await stored()).toEqual(before);
  });

  it("an address that only the store or the linked folder knows is not free", async () => {
    const { lib, file } = await both();
    await saveAssetFile("maps", "left.jpg", new Blob(["of a lost exhibit"]));
    await joinLibrary(file, open(lib), (slug) => slug === "maps-2");
    expect(lib.meta.exhibits[2]!.slug).toBe("maps-3");
    expect(await said("maps-3")).toEqual(["a plan"]);
  });

  it("a media file that the other library lacks is counted", async () => {
    const { lib, file } = await both();
    const dir = await (await (await file.fs.root()).getDirectory("maps")).getDirectory("assets");
    const w = await (await dir.getFile("plan-scan.jpg")).writable(); await w.close(); // empty reads as absent
    expect((await joinLibrary(file, open(lib), free)).missing).toEqual(["maps/assets/plan-scan.jpg"]);
  });
  it.each(["is not there", "is empty"])("an item whose picture %s in the other library is named before it comes, and counted after", async (how) => {
    const { lib, file } = await both(), dir = await (await (await file.fs.root()).getDirectory("maps")).getDirectory("assets");
    if (how === "is not there") await dir.remove("plan-scan.jpg"); else await (await (await dir.getFile("plan-scan.jpg")).writable()).close();
    expect((await previewJoin(file, lib.meta, () => ada, free)).lacks).toEqual([{ title: "Item plan", exhibit: "maps", item: "plan" }]);
    expect((await joinLibrary(file, open(lib), free)).missing).toEqual(["maps/assets/plan-scan.jpg"]);
  });

  it.each(["", "https://ada.example/lib/"])("the same for a library that was read from a file without the picture, made for the address “%s”", async (baseUrl) => {
    const { lib, file } = await both(), fs = new MemoryFilesystem();
    await publishLibrary(fs, file.loaded.library, () => [], { baseUrl, getAsset: async (_, name) => new Blob([name]) });
    await (await (await (await fs.root()).getDirectory("maps")).getDirectory("assets")).remove("plan-scan.jpg");
    const again = { loaded: await loadLibrary(fs), fs };
    expect((await previewJoin(again, lib.meta, () => ada, free)).lacks).toEqual([{ title: "Item plan", exhibit: "maps", item: "plan" }]);
    expect((await joinLibrary(again, open(lib), free)).missing).toEqual(["maps/assets/plan-scan.jpg"]);
  });

  it("a hidden item stays hidden, and a library with ids of an older Archie comes with new ones", async () => {
    const { lib, file } = await both({ id: "o3", hidden: true });
    await joinLibrary(file, open(lib), free);
    expect(lib.meta.exhibits[0]!.objects[2]).toMatchObject({ id: "letters.o3", hidden: true });
    expect((await notesOf("letters")).at(-1)!.target).toMatchObject({ source: expect.stringMatching(/letters\/canvas\/(letters\.o3|new)$/) });
  });

  it.each(["the other library", "this library"])("each note is on its item when %s has the addresses of a website", async (which) => {
    const SITE = "https://mill.example/lib/", plain = await both();
    await joinLibrary(plain.file, open(plain.lib), free);
    const places = async () => Object.fromEntries(await Promise.all(["letters", "atlas", "maps"].map(async (slug) => [slug, (await notesOf(slug)).map((r) => JSON.stringify(r.target)).sort()])));
    const right = await places();
    expect(JSON.stringify(right)).toContain(`${BASE}letters/canvas/new`);
    newDisk();
    const { lib, file } = await both();
    const atSite = (log: AnnotationLog): AnnotationLog => log.map((r) => ({ ...r, target: { ...(r.target as object), source: (r.target as { source: string }).source.replace(BASE, SITE) } }) as typeof r);
    if (which === "this library") {
      const s = await session("letters");
      await writeAnnotations(await openExhibitAnnotationsDir("letters") as FsDirectory, "working", atSite(s.entries), { baseUrl: BASE });
    } else file.loaded = { ...file.loaded, logs: Object.fromEntries(Object.entries(file.loaded.logs).map(([slug, log]) => [slug, atSite(log)])) };
    await joinLibrary(file, open(lib), free);
    expect(await places()).toEqual(right);
  });
});

describe("the Undo", () => {
  it("gives the first library again, byte for byte, and tells a linked folder what goes", async () => {
    const { lib, file } = await both(), before = await stored(), meta = lib.meta;
    const joined = await joinLibrary(file, open(lib), free);
    const files = await stored();
    expect(isAsJoined(structuredClone(lib.meta), joined)).toBe(true);
    expect(isAsJoined({ ...lib.meta, exhibits: lib.meta.exhibits.map((e) => ({ ...e, changedAt: "later" })) }, joined)).toBe(false);
    // Somebody looked at the new exhibit: that makes directories, and changes nothing.
    await keep("maps", await session("maps"));
    await openExhibitStructureDir("maps");
    const end = await undoJoin(joined, open(lib));
    expect(await stored()).toEqual(before);
    expect(lib.meta).toEqual(meta);
    expect(end.changed).toEqual(["letters"]);
    const came = Object.keys(files).filter((path) => path.includes("exhibits/letters/annotations/history/") && !(path in before)).map((path) => path.split("exhibits/letters/")[1]);
    expect(came).toHaveLength(1);
    expect(end.left).toHaveLength(5);
    expect(end.left).toEqual(expect.arrayContaining([{ slug: "letters", objId: "new" }, { slug: "letters", objId: "new", assetName: "new-scan.jpg" }, { slug: "letters", objId: "new", originalName: "raw-new.jpg" }, { slug: "maps" },
      ...came.map((history) => ({ slug: "letters", objId: expect.any(String), history }))]));
    const again = await joinLibrary(file, open(lib), free);
    expect(again.plan).toEqual(joined.plan);
  });

  it.each(["a note", "a detail", "a note that waits for its place"])("takes nothing back when %s changed since", async (what) => {
    const { lib, file } = await both(), joined = await joinLibrary(file, open(lib), free);
    if (what === "a note") { const s = await session("maps"); s.createNote({ target: on1("maps", "plan"), body: words("mine") }); await keep("maps", s); }
    else if (what === "a detail") { lib.patchExhibit("atlas", { summary: "New" }); await lib.persist(); expect(isAsJoined(lib.meta, joined)).toBe(false); }
    else await savePendingNotes({ maps: [{ id: "w", objectId: "plan", comment: "mine", tags: [] }] });
    const before = await stored();
    await expect(undoJoin(joined, open(lib))).rejects.toThrow("You changed something after the other library was added");
    expect(await stored()).toEqual(before);
  });
});

describe("nothing changes", () => {
  it.each(["media", "record", "stores"])("on a full device, with the %s", async (when) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { lib, file } = await both(), before = await stored(), meta = lib.meta;
    let full = false;
    on = (change) => {
      if (!change.startsWith("fill")) return;
      if (when === "media" ? change.includes("plan-scan") : when === "record" ? change.endsWith("/joining.json") : change.endsWith("library.json") && !full) { full = true; throw new DOMException("full", "QuotaExceededError"); }
    };
    await expect(joinLibrary(file, open(lib), free)).rejects.toThrow(/not enough free space.*Nothing was changed/);
    expect(full).toBe(true);
    expect(await stored()).toEqual(before);
    expect(lib.meta).toBe(meta);
  });

  it("on a full device, with the Undo: the joined library stays, and the words are about the Undo", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { lib, file } = await both(), joined = await joinLibrary(file, open(lib), free), before = await stored();
    on = (change) => { if (change.startsWith("fill") && change.endsWith("/joining.json")) throw new DOMException("full", "QuotaExceededError"); };
    await expect(undoJoin(joined, open(lib))).rejects.toThrow("There is not enough free space to undo this. Nothing was changed.");
    expect(await stored()).toEqual(before);
  });

  it("in a tab that may only read", async () => {
    const { lib, file } = await both(), before = await stored();
    setWriterGate(() => false);
    await expect(joinLibrary(file, open(lib), free)).rejects.toThrow(/read-only/);
    setWriterGate(null);
    expect(await stored()).toEqual(before);
  });

  it("when a page of notes here is damaged: what it holds would look as if it was not there", async () => {
    const { lib, file } = await both(), files = await stored(), page = Object.keys(files).find((p) => p.includes("letters/annotations/history/"))!;
    const damaged = { ...files, [page]: "{ torn" }, again = await restore(damaged);
    await expect(joinLibrary(file, open(again), free)).rejects.toThrow("Some notes or sections of “Letters” are damaged");
    expect(await stored()).toEqual(damaged);
    expect(lib).toBeDefined();
  });
});
