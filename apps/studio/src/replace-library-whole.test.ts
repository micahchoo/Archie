// Opening a library over another one is all or nothing. The page dies, or one write fails, at every change of
// the store in turn. The store, the ingest flow, the start and the exhibit session are real, over memory.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AnnotationSession, MemoryFilesystem, appendNewSection, asClientId, asExhibitId, asLibraryId, asObjectId, collectFiles, copyTree,
  loadLibrary, loadWorkingLibrary, pointToLibrary, publishLibrary, workingToLibrary, readStructureReport, sectionKey, writeStructure,
  type Filesystem, type FsDirectory, type Library, type SectionLog,
} from "@render/core";
import { createIngestFlows } from "./ingest-flows.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { publishDeps } from "./fake-publish-deps.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { bootLibrary, startWith } from "./library-boot.js";
import { removeOldLibraries } from "./library-swap.js";
import { forgetLibraryForTests } from "./open-library.js";
import { parkLibrary, parkedLibrary } from "./parked-library.js";
import { hasParkedNotes, parkNotes } from "./parked-notes.js";
import { resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";
import {
  clearExhibitAnnotations, clearExhibitStructure, loadLibraryMeta, loadPendingNotes, openExhibitAnnotationsDir, openExhibitStructureDir, readAssetBlob, readOriginalBlob, readThumbBytes,
  saveAssetFile, saveLibraryMeta, saveOriginalFile, savePendingNotes, saveThumbFile, type LibraryMeta,
} from "./store.js";
import { examplesOf } from "./stub-examples.js";

const PROJECT = "archie-demo-project";
const alice = asClientId("alice");
const settled = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
const notesOf = (text: string) => {
  const session = new AnnotationSession(alice);
  session.createNote({ target: "https://example.org/canvas/1", body: { type: "TextualBody", value: text } });
  return session;
};
const sectionsOf = (slug: string, title: string): SectionLog =>
  appendNewSection([], { key: sectionKey(asExhibitId(slug), "s1"), order: "i", objectId: "o1", title, lastEditor: alice, now: 1 }).log;

let disk: MemoryFilesystem;
/** The page's view of the disk; `on` sees every change before it is made, and can refuse it. */
let on: (change: string) => void;
const newPage = () => { resetSaveQueueForTests(); forgetLibraryForTests(); on = () => {}; stubStore(watchedFs(disk, (c) => on(c))); };

const OLD: LibraryMeta = {
  title: "Old library",
  exhibits: ["shared", "old-only", "sample"].map((slug) => ({
    id: `ex-${slug}`, slug, title: `Old ${slug}`, objects: [{ id: `ex-${slug}.o1`, source: "/assets/m.png", label: "old", width: 4, height: 4 }],
  })),
};
async function storeOld(): Promise<void> {
  await saveLibraryMeta(OLD);
  for (const { slug } of OLD.exhibits) {
    await notesOf(`old note in ${slug}`).save((await openExhibitAnnotationsDir(slug))!);
    await writeStructure((await openExhibitStructureDir(slug))!, "working", sectionsOf(slug, `old section in ${slug}`));
    for (const save of [saveAssetFile, saveThumbFile, saveOriginalFile]) await save(slug, "m.png", new Blob([`old ${slug}`]));
  }
  await savePendingNotes({ shared: [{ id: "p", objectId: "ex-shared.o1", comment: "old, to place", tags: [] }] });
}

/** A saved library with the ids of the first scheme, so that opening it migrates them too. */
async function savedLibrary(): Promise<MemoryFilesystem> {
  const saved: Library = {
    id: asLibraryId("lib"), title: "New library",
    exhibits: ["shared", "new-only"].map((slug) => ({
      id: asExhibitId(slug), slug, title: `New ${slug}`,
      objects: [{ id: asObjectId("o1"), source: "/assets/m.png", label: "new", width: 4, height: 4, originalName: "m.png", thumbnail: "/assets-thumb/m.png" }],
    })),
  };
  const bytes = (slug: string) => new TextEncoder().encode(`new ${slug}`).buffer as ArrayBuffer;
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, saved, (id) => notesOf(`new note in ${id}`).entries, {
    getAsset: async (slug) => bytes(slug), getThumbnail: async (slug) => bytes(slug), getOriginal: async (slug) => bytes(slug),
    getStructure: (id: string) => sectionsOf(id, `new section in ${id}`),
  });
  return fs;
}

/** All that a person would find in the stored library. */
async function contents() {
  const meta = (await loadLibraryMeta())!;
  const text = async (bytes: Blob | ArrayBuffer | null) => (bytes === null ? null : new Response(bytes).text());
  const exhibits = [];
  for (const { slug, id, title, objects } of meta.exhibits) {
    const session = await AnnotationSession.load((await openExhibitAnnotationsDir(slug))!, alice);
    const sections = await readStructureReport((await openExhibitStructureDir(slug))!, "working", asExhibitId(id));
    exhibits.push({
      slug, title, objects: objects.map((o) => o.id), damaged: session.loadCorruption.length + sections.corrupt.length,
      notes: session.notes().map((n) => (n.body as { value: string }).value),
      sections: sections.log.map((s) => [s.title, s.objectId]),
      image: await text(await readAssetBlob(slug, "m.png")), thumbnail: await text(await readThumbBytes(slug, "m.png")), original: await text(await readOriginalBlob(slug, "m.png")),
    });
  }
  return { title: meta.title, exhibits, pending: await loadPendingNotes() };
}
/** What the next start shows, and what is left on the disk after it. */
async function restart() {
  newPage();
  let shown: LibraryMeta | undefined;
  expect(await bootLibrary({ examples: examplesOf(), install: (meta) => { shown = meta; }, persist: async () => { throw new Error("the start found no library"); } })).toBeNull();
  await removeOldLibraries();
  const found = await contents();
  expect(shown!.title).toBe(found.title);
  return found;
}
const inStore = async () => { const names: string[] = []; for await (const e of (await (await disk.root()).getDirectory(PROJECT)).entries()) names.push(e.name); return names.sort(); };
const libraries = async () => (await inStore()).filter((n) => n.startsWith("lib-") || n === "library.json");

function openLibrary(source: Filesystem) {
  const ctx = replaceCtx();
  ctx.lib.meta.exhibits = OLD.exhibits;
  const setMeta = vi.spyOn(ctx.lib, "setMeta"), finish = vi.spyOn(ctx, "finishReplace");
  const done = loadLibrary(source).then((loaded) => createIngestFlows(ctx).replaceProjectFrom(loaded, source));
  return { done, setMeta, finish };
}

beforeEach(() => {
  disk = new MemoryFilesystem();
  stubLocalStorage();
  newPage();
  for (const level of ["warn", "info", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
// The clean-up after a replace runs on its own. It must end in the page of its own test.
afterEach(async () => { on = () => {}; await settled(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each([
  ["a library in the first layout", async () => { await storeOld(); }],
  ["a library that was itself opened over another", async () => {
    await saveLibraryMeta({ exhibits: [] });
    await openLibrary(await savedLibrary()).done;
    await settled();
    await clearExhibitAnnotations("shared");
    await clearExhibitStructure("shared");
    await storeOld();
  }],
])("over %s", (_name, setUp) => {
  let before: MemoryFilesystem, source: MemoryFilesystem;
  let old: Awaited<ReturnType<typeof contents>>, fresh: typeof old, changes: string[];
  /** The store as it was before the replace, on a new page. */
  const again = async () => { disk = new MemoryFilesystem(); await copyTree(before, disk); newPage(); await loadLibraryMeta(); };

  beforeEach(async () => {
    await setUp();
    source = await savedLibrary();
    old = await restart();
    before = new MemoryFilesystem();
    await copyTree(disk, before);
    changes = [];
    await again();
    on = (c) => { changes.push(c); };
    await openLibrary(source).done;
    await settled();
    fresh = await restart();
  });

  it("opens all of the new library and leaves nothing of the old one", async () => {
    expect(old).toMatchObject({ title: "Old library", pending: { shared: [{ comment: "old, to place" }] } });
    expect(old.exhibits).toHaveLength(3);
    for (const e of old.exhibits) expect(e).toMatchObject({ damaged: 0, notes: [`old note in ${e.slug}`], image: `old ${e.slug}`, thumbnail: `old ${e.slug}`, original: `old ${e.slug}` });
    expect(fresh.title).toBe("New library");
    expect(fresh.pending).toEqual({});
    expect(fresh.exhibits).toEqual(["shared", "new-only"].map((slug) => ({
      slug, title: `New ${slug}`, objects: [`${slug}.o1`], damaged: 0, notes: [`new note in ${slug}`], sections: [[`new section in ${slug}`, `${slug}.o1`]],
      image: `new ${slug}`, thumbnail: `new ${slug}`, original: `new ${slug}`,
    })));
    expect(await inStore()).toEqual(["id-scheme.json", expect.stringMatching(/^lib-/)]);
    // The copy does not say when an exhibit changed. Its newest note does.
    for (const e of (await loadLibraryMeta())!.exhibits) expect(e.changedAt, e.slug).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it("the page dies at any change of the store: the next start shows one library, whole", async () => {
    const seen = new Set<string>();
    for (let at = 0; at < changes.length; at++) {
      await again();
      let n = 0;
      on = () => { if (n++ >= at) throw new Error("the page is gone"); };
      await openLibrary(source).done.catch(() => {});
      await settled();
      const found = await restart();
      expect(found, `died at ${at}: ${changes[at]}`).toEqual(found.title === "Old library" ? old : fresh);
      expect(await libraries(), `after ${changes[at]}`).toHaveLength(1);
      seen.add(found.title!);
    }
    expect(changes.length).toBeGreaterThan(60);
    expect(seen).toEqual(new Set(["Old library", "New library"]));
  }, 60_000);

  it("one file does not fit: the old library stays, on screen too, and what was written is removed", async () => {
    const commit = changes.lastIndexOf(`fill ${PROJECT}/id-scheme.json`);
    expect(commit).toBeGreaterThan(50);
    for (let at = 0; at <= commit; at++) {
      if (/^remove .*\/annotations\/heads\.json$/.test(changes[at]!)) continue; // it needs no room, and a save goes on without it
      await again();
      let n = 0;
      let refused: string | null = null; // that file fits at no time: a page of notes is tried once more by itself
      on = (c) => { if (n++ === at) refused = c; if (c === refused) throw new DOMException("full", "QuotaExceededError"); };
      const { done, setMeta, finish } = openLibrary(source);
      await expect(done, `failed at ${at}: ${changes[at]}`).rejects.toThrow(/not enough space/);
      expect([setMeta.mock.calls.length, finish.mock.calls.length]).toEqual([0, 0]);
      expect(await contents(), changes[at]!).toEqual(old);
      expect(await libraries(), changes[at]!).toHaveLength(1);
    }
  }, 60_000);
});

it("a start puts nothing over a library whose directory is missing or whose marker is damaged", async () => {
  await storeOld();
  await openLibrary(await savedLibrary()).done;
  await settled();
  const project = await (await disk.root()).getDirectory(PROJECT);
  const [store] = await libraries();
  const start = async () => { newPage(); const persist = vi.fn(); const said = await bootLibrary({ examples: examplesOf(), install: () => {}, persist }); expect(persist).not.toHaveBeenCalled(); return said; };
  const marker = await project.getFile("id-scheme.json"), good = await marker.readable();
  const fill = async (data: string | ArrayBuffer) => { const w = await marker.writable(); await w.write(data); await w.close(); };
  await fill("{ damaged");
  expect(await start()).toMatch(/still there/);
  await fill(good);
  expect(await start()).toBeNull();
  await project.remove(store!);
  expect(await start()).toMatch(/reload/i);
  expect(await libraries()).toEqual([]);
});

describe("the file that names the library is lost after a change", () => {
  const projectDir = async () => (await disk.root()).getDirectory(PROJECT);
  const put = async (dir: FsDirectory, name: string, text: string) => { const w = await (await dir.getFile(name, { create: true })).writable(); await w.write(text); await w.close(); };
  const start = async () => {
    newPage();
    const persist = vi.fn(async () => { await saveLibraryMeta(OLD); });
    const said = await bootLibrary({ examples: examplesOf(), install: () => {}, persist });
    await removeOldLibraries().catch(() => {}); // App does not come here after a refusal; it must be safe alone too
    return { said, stored: persist.mock.calls.length };
  };

  it.each([
    ["absent", (dir: FsDirectory) => dir.remove("id-scheme.json")],
    ["empty", (dir: FsDirectory) => put(dir, "id-scheme.json", "")],
    ["damaged", (dir: FsDirectory) => put(dir, "id-scheme.json", "{ torn")],
    ["one from before the change", (dir: FsDirectory) => put(dir, "id-scheme.json", `{"idScheme":2}`)],
  ])("%s: two starts say that the work is there, and all of it is", async (_name, lose) => {
    await storeOld();
    await openLibrary(await savedLibrary()).done;
    await settled();
    const whole = await restart();
    const dir = await projectDir(), marker = new TextDecoder().decode(await (await dir.getFile("id-scheme.json")).readable());
    await lose(dir);
    const files = await collectFiles(dir);
    for (let i = 0; i < 2; i++) expect(await start()).toEqual({ said: expect.stringMatching(/still there/), stored: 0 });
    expect(await collectFiles(dir)).toEqual(files);
    await expect(loadWorkingLibrary(disk)).rejects.toThrow(/still there/); // the Viewer
    await put(dir, "id-scheme.json", marker);
    expect(await restart()).toEqual(whole);
  });

  it("the record of a move that did not end goes with its library", async () => {
    await storeOld();
    await put(await projectDir(), "moving.json", "{}");
    await openLibrary(await savedLibrary()).done;
    await settled();
    await restart();
    expect(await inStore()).not.toContain("moving.json");
  });

  it("the clean-up removes nothing while the named library is not whole", async () => {
    await storeOld();
    const dir = await projectDir();
    await put(await dir.getDirectory("lib-other", { create: true }), "library.json", "{}");
    await dir.remove("library.json");
    const files = await collectFiles(dir);
    await removeOldLibraries();
    expect(await collectFiles(dir)).toEqual(files);
  });

  it("a start that finds no whole library does not say that the work is there", async () => {
    await storeOld();
    const dir = await projectDir();
    await dir.getDirectory("lib-gutted", { create: true });
    await pointToLibrary(dir, "lib-gutted");
    const { said, stored } = await start();
    expect({ said, stored }).toEqual({ said: expect.stringMatching(/can't find your library.*nothing was changed/i), stored: 0 });
    expect(said).not.toMatch(/still there/);
  });

  it("a first start with an unfinished copy beside it is still a first start", async () => {
    await (await (await (await disk.root()).getDirectory(PROJECT, { create: true })).getDirectory("lib-part", { create: true })).getDirectory("exhibits", { create: true });
    expect(await start()).toEqual({ said: null, stored: 1 });
    expect(await libraries()).toEqual(["library.json"]);
  });
});

it("an export of a library that another tab replaces is whole, or fails: at every read in turn", async () => {
  await storeOld();
  await openLibrary(await savedLibrary()).done; // a library in its own directory; the first layout is the second round
  await settled();
  const second = new MemoryFilesystem();
  await copyTree(disk, second);
  for (const layout of ["first", "own directory"] as const) {
    const make = async () => { if (layout === "first") { disk = new MemoryFilesystem(); newPage(); await storeOld(); } else { disk = new MemoryFilesystem(); await copyTree(second, disk); newPage(); } };
    let at = -1, reads = 0;
    /** What the other tab does to the disk: its marker first, then it removes the old library. */
    const replace = async () => {
      const dir = await (await disk.root()).getDirectory(PROJECT);
      const names: string[] = [];
      for await (const e of dir.entries()) names.push(e.name);
      await pointToLibrary(dir, "lib-theirs");
      const theirs = await (await dir.getDirectory("lib-theirs", { create: true })).getFile("library.json", { create: true });
      const w = await theirs.writable(); await w.write("{}"); await w.close();
      for (const name of names) if (name !== "id-scheme.json") await dir.remove(name);
    };
    const hook = async () => { if (reads++ === at) await replace(); };
    const spy = (dir: FsDirectory): FsDirectory => ({
      getDirectory: async (n, o) => { await hook(); return spy(await dir.getDirectory(n, o)); },
      getFile: async (n, o) => { await hook(); const f = await dir.getFile(n, o); return { readable: async () => { await hook(); return f.readable(); }, getFile: async () => { await hook(); return f.getFile(); }, size: () => f.size(), writable: () => f.writable() }; },
      remove: (n) => dir.remove(n),
      entries: () => (async function* () { await hook(); yield* dir.entries(); })(),
    });
    const run = async () => {
      await make();
      const meta = (await loadLibraryMeta())!;
      stubStore({ root: async () => spy(await disk.root()) });
      reads = 0;
      const out = new MemoryFilesystem();
      await createPublishFlows(publishDeps(() => workingToLibrary(meta), {
        loadAllLogs: async () => Object.fromEntries(await Promise.all(meta.exhibits.map(async (e) => [e.id, (await AnnotationSession.load((await openExhibitAnnotationsDir(e.slug))!, alice)).entries]))),
      })).writeToFolder(out);
      return Object.keys(await collectFiles(await out.root())).filter((p) => !p.endsWith("archie.json")).sort();
    };
    const whole = await run();
    const total = reads;
    expect(whole.filter((p) => p.includes("/assets/")).length).toBeGreaterThan(1);
    expect(whole.filter((p) => p.includes("/structure/history/s1.json")).length).toBeGreaterThan(1);
    let failed = 0;
    for (at = 0; at < total; at++) {
      const got = await run().catch((e: unknown) => { failed++; return e; });
      if (Array.isArray(got)) expect(got, `${layout}: replaced at read ${at} of ${total}`).toEqual(whole);
      else expect(String(got), `${layout}: ${at}`).toMatch(/different library|no such|missing/i);
    }
    expect(failed).toBe(total); // a replace before the last look is always seen
  }
}, 60_000);

it("notes that were parked for the old library do not reach the new one when the page dies right after the change", async () => {
  await storeOld();
  parkNotes("shared", notesOf("parked").entries);
  const key = localStorage.key(0)!, note = localStorage.getItem(key)!;
  await openLibrary(await savedLibrary()).done;
  await settled();
  localStorage.setItem(key, note); // a page that died at the change had no time to remove it
  newPage();
  expect((await loadLibraryMeta())!.title).toBe("New library");
  expect(hasParkedNotes("shared")).toBe(false); // App restores them at this point, before the old library is removed
  await removeOldLibraries();
  expect(localStorage.length).toBe(0);
});

it("an edit of library text that a closing page parked stays with the library it was typed in", async () => {
  await storeOld();
  await loadLibraryMeta();
  parkLibrary({ ...OLD, title: "Typed in the old one" });
  const key = localStorage.key(0)!, parked = localStorage.getItem(key)!;
  await openLibrary(await savedLibrary()).done;
  await settled();
  expect(localStorage.length).toBe(0);
  localStorage.setItem(key, parked); // a page that died at the change had no time to remove it
  expect((await restart()).title).toBe("New library");

  parkLibrary({ ...(await loadLibraryMeta())!, title: "Typed in the new one" });
  newPage();
  await loadLibraryMeta();
  expect(parkedLibrary()?.title).toBe("Typed in the new one");
});

it("an edit that is parked right after the change is of the new library", async () => {
  await storeOld();
  await loadLibraryMeta();
  await openLibrary(await savedLibrary()).done;
  parkLibrary({ title: "Typed at once", exhibits: [] });
  await settled();
  newPage();
  await loadLibraryMeta();
  expect(parkedLibrary()?.title).toBe("Typed at once");
});

it("a tab that loses the writer role in the middle stops, and the next start removes what it wrote", async () => {
  await storeOld();
  const old = await restart();
  let writer = true;
  setWriterGate(() => writer);
  on = (c) => { if (c.endsWith("new-only")) writer = false; };
  const { done, finish } = openLibrary(await savedLibrary());
  await expect(done).rejects.toThrow(/read-only/);
  expect(finish).not.toHaveBeenCalled();
  expect(await libraries()).toHaveLength(2);
  expect(await restart()).toEqual(old);
  expect(await libraries()).toEqual(["library.json"]);
});

it("the Viewer's live source follows the change", async () => {
  await storeOld();
  await openLibrary(await savedLibrary()).done;
  const live = (await loadWorkingLibrary(disk))!;
  expect(live.meta.title).toBe("New library");
  expect(live.getLog("shared").map((r) => (r.body as { value: string }).value)).toEqual(["new note in shared"]);
  expect(await (await live.getAsset("shared", "m.png"))!.text()).toBe("new shared");
  expect(await (await live.getThumbnail("shared", "m.png"))!.text()).toBe("new shared");
});

it("a tab that still shows the old library reads nothing of the new one", async () => {
  await storeOld();
  setWriterGate(() => false); // this tab only reads; the other tab replaces the library
  const project = await (await disk.root()).getDirectory(PROJECT);
  await project.getDirectory("lib-other", { create: true });
  await pointToLibrary(project, "lib-other");
  await expect(openExhibitAnnotationsDir("shared")).rejects.toThrow(/different library/);
  expect(await (await readAssetBlob("shared", "m.png"))!.text()).toBe("old shared"); // its own, while that is still there
  setWriterGate(null); // and nothing that it writes later lands there
  await expect(saveLibraryMeta(OLD)).rejects.toThrow(/different library/);
});

describe("media that the source cannot give", () => {
  /** `fs` where reading or listing `path` fails. */
  const broken = (fs: Filesystem, path: string, how: "read" | "list" | "stream"): Filesystem => {
    const fail = () => { throw new DOMException("the disk did not answer", "NotReadableError"); };
    const wrap = (dir: FsDirectory, at: string): FsDirectory => ({
      getDirectory: async (n, o) => { if (how === "list" && at + n === path) fail(); return wrap(await dir.getDirectory(n, o), `${at}${n}/`); },
      getFile: async (n, o) => {
        const file = await dir.getFile(n, o);
        if (at + n !== path) return file;
        const blob = await file.getFile();
        // The file opens, and then its content cannot be read: the copy finds out in the middle of its write.
        for (const read of ["arrayBuffer", "text", "stream"]) Object.defineProperty(blob, read, { value: read === "stream" ? () => new ReadableStream({ pull: fail }) : async () => fail() });
        return { readable: file.readable, writable: file.writable, size: file.size, getFile: async () => (how === "stream" ? blob : fail()) };
      },
      remove: (n) => dir.remove(n), entries: () => dir.entries(),
    });
    return { root: async () => wrap(await fs.root(), "") };
  };

  it.each(["read", "stream", "empty"] as const)("one image (%s) is left out and named; the rest opens", async (how) => {
    await storeOld();
    let source: Filesystem = await savedLibrary();
    if (how === "empty") await (await (await (await (await (await source.root()).getDirectory("shared")).getDirectory("assets")).getFile("m.png")).writable()).close();
    else source = broken(source, "shared/assets/m.png", how);
    const { missing } = await openLibrary(source).done;
    expect(missing).toEqual(["shared/assets/m.png"]);
    const { title, exhibits } = await contents();
    expect(title).toBe("New library");
    expect(exhibits.map((e) => [e.slug, e.image, e.thumbnail])).toEqual([["shared", null, "new shared"], ["new-only", "new new-only", "new new-only"]]);
  });

  it("a media directory that cannot be read is not taken for none: the open is refused", async () => {
    await storeOld();
    const old = await contents();
    const { done } = openLibrary(broken(await savedLibrary(), "new-only/assets", "list"));
    await expect(done).rejects.toThrow("the disk did not answer");
    expect(await contents()).toEqual(old);
    expect(await libraries()).toEqual(["library.json"]);
  });
});

it("an image whose write failed is missing, and the good one it was to replace stays", async () => {
  await saveLibraryMeta(OLD);
  on = (c) => { if (c.startsWith("fill") && c.endsWith(".png")) throw new DOMException("full", "QuotaExceededError"); };
  for (const save of [saveAssetFile, saveThumbFile, saveOriginalFile]) await expect(save("shared", "m.png", new Blob(["x"]))).rejects.toThrow("full");
  expect([await readAssetBlob("shared", "m.png"), await readThumbBytes("shared", "m.png"), await readOriginalBlob("shared", "m.png")]).toEqual([null, null, null]);
  on = () => {};
  await saveAssetFile("shared", "m.png", new Blob(["good"]));
  on = () => { throw new DOMException("full", "QuotaExceededError"); };
  await expect(saveAssetFile("shared", "m.png", new Blob(["worse"]))).rejects.toThrow("full");
  expect(await (await readAssetBlob("shared", "m.png"))!.text()).toBe("good");
});

it("a library with a damaged library.json that was set aside is not removed", async () => {
  await storeOld();
  const project = await (await disk.root()).getDirectory(PROJECT);
  const w = await (await project.getFile("library.json.corrupt", { create: true })).writable();
  await w.write("{ torn"); await w.close();
  await openLibrary(await savedLibrary()).done;
  await settled();
  await restart();
  expect(Object.keys(await collectFiles(project)).filter((p) => p.startsWith("exhibits/old-only/")).length).toBeGreaterThan(3);
});

// What a power cut can do: the file is there, and it has 0 bytes.
async function emptied(dir: FsDirectory): Promise<void> {
  await (await (await dir.getFile("library.json", { create: true })).writable()).close();
}
it("a library.json that lost all its text costs no picture and no note, and none is offered as unused", async () => {
  await storeOld();
  const project = await (await disk.root()).getDirectory(PROJECT);
  const { "library.json": _, ...before } = await collectFiles(project);
  expect(Object.keys(before).filter((path) => path.includes("/assets/"))).toHaveLength(3);
  await emptied(project);
  const DEFAULTS: LibraryMeta = { title: "The start of a new library", exhibits: [] };
  const start = async () => {
    newPage();
    stubLocalStorage();
    Object.assign(navigator, { locks: { query: async () => ({ held: [{ name: "archie.open-tab" }] }) } });
    let shown = DEFAULTS, saves = 0;
    const said = await bootLibrary({ examples: examplesOf(), install: (meta) => { shown = { ...DEFAULTS, ...meta }; }, persist: async () => { saves++; await saveLibraryMeta(shown); } });
    if (said === null) await removeOldLibraries();
    else expect(said).toMatchObject({ message: expect.stringMatching(/still stored/), mayStartNew: true });
    return said === null ? { shown, saves } : { saves };
  };
  // The start refuses, and changes nothing.
  expect(await start()).toEqual({ saves: 0 });
  expect(await collectFiles(project)).toEqual({ ...before, "library.json": { text: "" } });
  // The person starts a new list. The empty file is set aside first.
  const session = new Map<string, string>();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) });
  startWith("new");
  expect(await start()).toEqual({ shown: DEFAULTS, saves: 1 });
  expect((await loadLibraryMeta())!.title).toBe(DEFAULTS.title);
  for (let reload = 0; reload < 2; reload++) {
    const now = await collectFiles(project);
    expect(now["library.json.corrupt"]).toEqual({ text: "" });
    expect(now).toMatchObject(before);
    const { findUnusedMedia } = await import("./unused-media.js");
    const space = { store: async () => {}, onScreen: () => [DEFAULTS], openExhibit: () => null, titleOf: () => null, endUndo: () => {}, state: () => ({ readOnly: false, tookOver: false, importing: false, copying: false, busy: false }) };
    expect(await findUnusedMedia(space)).toMatchObject({ bytes: 0, damaged: { place: "library.json.corrupt" } });
    expect(await start()).toEqual({ shown: DEFAULTS, saves: 0 });
  }
  // Nor when another library is opened over it.
  await openLibrary(await savedLibrary()).done;
  await settled();
  await restart();
  expect(await collectFiles(project)).toMatchObject(before);
});

it("a library that was opened over another one, and whose library.json lost all its text, is not started over", async () => {
  await storeOld();
  await openLibrary(await savedLibrary()).done;
  await settled();
  await restart();
  const project = await (await disk.root()).getDirectory(PROJECT);
  let name = "";
  for await (const entry of project.entries()) if (entry.name.startsWith("lib-")) name = entry.name;
  await emptied(await project.getDirectory(name));
  const before = await collectFiles(project);
  newPage();
  expect(await bootLibrary({ examples: examplesOf(), install: () => {}, persist: async () => { throw new Error("nothing may be stored"); } })).toMatchObject({ message: expect.stringMatching(/Nothing was changed.*still stored/) });
  expect(await collectFiles(project)).toEqual(before);
});
