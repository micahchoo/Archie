// What a bound folder must still delete, over a restart of Studio. A wrong deletion in the author's folder cannot
// be undone, so most of these say what must stay. The store, its stored record and the folder writer are real;
// only the folder's permission and the browser's own media are stubbed.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem, publishLibrary, type Filesystem, type FsDirectory, type Library } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";
import { writeMirrorToken } from "./mirror-stamp.js";

// Each start loads the store's modules again, and in a full run these wait behind the modules of all other tests.
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

const stored = stubLocalStorage();
const reopenFolderBinding = vi.fn();
const pickFolderBinding = vi.fn();
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen,
  folderSinkSupported: () => true, pickFolderBinding, reopenFolderBinding, forgetFolderBinding: async () => {}, isSameFolder: async () => false,
}));

const item = (id: string, file = `${id}.jpg`) => ({ id, label: id, source: `/assets/${file}`, width: 10, height: 10 });
const exhibit = (slug: string, ...objects: object[]) => ({ id: `ex-${slug}`, slug, title: slug, objects });
const library = (...exhibits: object[]) => ({ id: "lib", title: "L", exhibits }) as unknown as Library;
const KEEP = exhibit("keep", item("K"));
const MAP = exhibit("map", item("M"));
const whole = library(KEEP, MAP), withoutMap = library(KEEP);

const readable = async () => new Blob(["img"]);
const unreadable = async () => null;
const publish = (fs: Filesystem, lib: Library, more: object = {}) => publishLibrary(fs, lib, () => [], { getAsset: readable, ...more });
let folder: MemoryFilesystem;
let disk = new MemoryFilesystem(), isFull = false; // the browser's own store
let rest: () => Promise<unknown> = () => Promise.resolve();
const has = async (path: string, fs = folder) => {
  let dir: FsDirectory = await fs.root();
  const names = path.split("/"), leaf = names.pop()!;
  try { for (const n of names) dir = await dir.getDirectory(n); await dir.getFile(leaf); return true; } catch { return false; }
};

/** Studio starts, with this library in the browser. A second call is a reload: its store and localStorage are kept. */
const told = vi.fn();
async function start(lib: Library, { getAsset = readable as () => Promise<Blob | null>, mayWrite = true } = {}) {
  await rest(); // the page before this one has stored what it knows of the folder
  vi.resetModules();
  stubStore(watchedFs(disk, (change) => { if (isFull && change.startsWith("fill")) throw new DOMException("full", "QuotaExceededError"); }));
  (await import("./save-queue.svelte.js")).setWriterGate(() => mayWrite);
  const { createBindingStore } = await import("./binding-store.svelte.js");
  rest = (await import("./link-record.js")).storedLink;
  const page = { lib, breaks: null as null | (() => void), asked: undefined as undefined | ((objects: unknown, exhibits: unknown) => void) }; // `breaks`: what happens before a write fails
  const store = createBindingStore({
    flushExhibit: async () => {},
    writeToFolder: async (fs, plan) => {
      if (page.breaks) { page.breaks(); throw new Error("disk full"); }
      page.asked?.(plan?.removedObjects, plan?.removedExhibits);
      return { ...await publish(fs, page.lib, { getAsset, ...plan }), receipt: null };
    },
    downloadProjectZip: async () => true, replaceProjectFrom: async () => ({ missing: [] }),
    openFile: async () => {}, library: () => ({}) as never, zipName: () => "l", confirmReplace: async () => true, confirmHalf: async () => false, tell: told,
  });
  await store.boot();
  return Object.assign(page, { store });
}
const lock = () => reopenFolderBinding.mockResolvedValue(null);
const unlock = () => reopenFolderBinding.mockImplementation(async () => ({ fs: folder, name: "F", key: "k" }));
/** Delete `map` while the browser gives no access to the folder, and close the page. */
async function deleteMapWithoutAccess() {
  lock();
  const page = await start(withoutMap);
  page.store.markExhibitRemoved("map");
  await page.store.autosaveToFolder();
  expect(page.store.stopped).toBe("unreachable");
  return page;
}

beforeEach(async () => {
  await rest();
  stored.clear();
  disk = new MemoryFilesystem(); isFull = false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  folder = new MemoryFilesystem();
  // The library was saved in the folder on an earlier day.
  const { store } = await start(whole);
  pickFolderBinding.mockResolvedValue({ fs: folder, name: "F", key: "k" });
  await store.saveProject();
  expect(await has("map/assets/M.jpg")).toBe(true);
});

describe("deleted while the folder could not be reached, then a restart", () => {
  it("the exhibit's files go, and nothing else", async () => {
    await deleteMapWithoutAccess();
    unlock();
    const { store } = await start(withoutMap);
    await store.autosaveToFolder();
    expect(await has("map/manifest.json")).toBe(false);
    expect(await has("keep/assets/K.jpg")).toBe(true);
    expect(store.dirty).toBe(false);
  });

  it("the files of a deleted item go, also when many were deleted at once", async () => {
    lock();
    const rest = library(exhibit("keep", item("K")));
    folder = new MemoryFilesystem();
    pickFolderBinding.mockResolvedValue({ fs: folder, name: "F", key: "k" });
    const first = await start(library(exhibit("keep", item("K"), item("A"), item("B"))));
    first.store.closeProject();
    await first.store.saveProject();
    first.lib = rest;
    for (const id of ["A", "B"]) first.store.markObjectRemoved("keep", id, `${id}.jpg`);
    await Promise.resolve(); // the page goes on, if only for a moment
    unlock();
    await (await start(rest)).store.autosaveToFolder();
    expect([await has("keep/assets/A.jpg"), await has("keep/assets/B.jpg"), await has("keep/assets/K.jpg")]).toEqual([false, false, true]);
  });

  it("a write that breaks keeps the list, for this visit and for the next", async () => {
    await deleteMapWithoutAccess();
    unlock();
    const page = await start(withoutMap);
    page.breaks = () => {};
    await page.store.autosaveToFolder();
    expect(await has("map/manifest.json")).toBe(true);
    await (await start(withoutMap)).store.autosaveToFolder();
    expect(await has("map/manifest.json")).toBe(false);
  });
});

describe("the history of a note that an Undo of a join took out", () => {
  const NOTE = "annotations/history/01J00000000000000000000000.json";
  it("goes from the folder, also after a restart, and the exhibit stays", async () => {
    lock();
    const { store } = await start(whole);
    store.markObjectRemoved("map", "M", undefined, undefined, NOTE);
    store.markExhibitDirty("map"); // as each join and Undo does
    await store.autosaveToFolder();
    unlock();
    const next = await start(whole), asked = vi.fn();
    next.asked = asked;
    await next.store.autosaveToFolder();
    expect(asked).toHaveBeenCalledWith([{ slug: "map", objId: "M", history: NOTE }], []);
    expect(await has("map/assets/M.jpg")).toBe(true);
  });
});

describe("the folder is not as Archie left it: what is there stays", () => {
  const theirs = library(exhibit("map", item("THEIRS")));

  it("another computer wrote it, and the author saves over it", async () => {
    await deleteMapWithoutAccess();
    await publish(folder, theirs);
    await writeMirrorToken(folder, "theirs");
    unlock();
    const { store } = await start(withoutMap);
    await store.autosaveToFolder();
    expect(store.stopped).toBe("changed");
    await store.saveProject();
    expect(await has("map/assets/THEIRS.jpg")).toBe(true);
  });

  for (const when of ["before", "after"]) it(`the same in one visit, with the exhibit deleted ${when} the author is told`, async () => {
    lock();
    const page = await start(withoutMap);
    if (when === "before") page.store.markExhibitRemoved("map"); else page.store.markLibraryDirty();
    await page.store.autosaveToFolder();
    await publish(folder, theirs);
    await writeMirrorToken(folder, "theirs");
    unlock();
    await page.store.autosaveToFolder();
    expect(page.store.stopped).toBe("changed");
    expect(page.store.error).toContain("What you deleted here stays in the folder");
    expect(page.store.error).toContain("Only the old pages of notes that you moved go");
    if (when === "after") page.store.markExhibitRemoved("map");
    await page.store.saveProject();
    expect(page.store.dirty).toBe(false);
    expect(await has("map/assets/THEIRS.jpg")).toBe(true);
  });

  it("another computer wrote it after a write of ours broke, and the author saves over it", async () => {
    await deleteMapWithoutAccess();
    unlock();
    const page = await start(withoutMap);
    page.breaks = () => {};
    await page.store.autosaveToFolder();
    page.breaks = null;
    await publish(folder, theirs);
    await writeMirrorToken(folder, "theirs");
    await page.store.autosaveToFolder();
    expect(page.store.stopped).toBe("changed");
    await page.store.saveProject();
    expect(await has("map/assets/THEIRS.jpg")).toBe(true);
  });

  it("a copy without Archie's hidden file is there in its place", async () => {
    await deleteMapWithoutAccess();
    folder = new MemoryFilesystem();
    await publish(folder, theirs);
    unlock();
    await (await start(withoutMap)).store.autosaveToFolder();
    expect(await has("map/assets/THEIRS.jpg")).toBe(true);
  });

  it("git brought a colleague's library, and left Archie's hidden file alone", async () => {
    await deleteMapWithoutAccess();
    await publish(folder, theirs);
    unlock();
    await (await start(withoutMap)).store.autosaveToFolder();
    expect(await has("map/assets/THEIRS.jpg")).toBe(true);
  });
});

describe("the library has it again: the folder's copy stays, also when the browser cannot read its own", () => {
  it("Undo of a deleted item, before the restart", async () => {
    lock();
    const { store } = await start(whole);
    store.markObjectRemoved("keep", "K", "K.jpg");
    store.markAssetsDirty("keep"); // Undo
    await store.autosaveToFolder();
    unlock();
    await (await start(whole, { getAsset: unreadable })).store.autosaveToFolder();
    expect(await has("keep/assets/K.jpg")).toBe(true);
  });

  it("the page closed before the library without the exhibit was stored", async () => {
    await deleteMapWithoutAccess();
    unlock();
    await (await start(whole, { getAsset: unreadable })).store.autosaveToFolder();
    expect(await has("map/assets/M.jpg")).toBe(true);
  });

  it("an exhibit made at the address after the restart takes it off the list, for good", async () => {
    await deleteMapWithoutAccess();
    const second = await start(whole);
    second.store.markAssetsDirty("map");
    await second.store.autosaveToFolder();
    unlock();
    // This library lacks it, so only the list can answer.
    await (await start(withoutMap)).store.autosaveToFolder();
    expect(await has("map/assets/M.jpg")).toBe(true);
  });
});

describe("the list belongs to one folder and one library", () => {
  /** A folder with an exhibit at the address of the deleted one, and the token and marker of the first folder. */
  async function twin() {
    const fs = new MemoryFilesystem();
    await publish(fs, whole);
    const { mirrorToken } = JSON.parse([...stored.values()].find((v) => v.includes("mirrorToken"))!) as { mirrorToken: string };
    await writeMirrorToken(fs, mirrorToken);
    return fs;
  }

  it("another folder chosen", async () => {
    await deleteMapWithoutAccess();
    folder = await twin();
    const { store } = await start(withoutMap);
    store.closeProject();
    pickFolderBinding.mockResolvedValue({ fs: folder, name: "G", key: "other" });
    await store.saveProject();
    expect(await has("map/assets/M.jpg")).toBe(true);
    unlock();
    const next = await start(withoutMap);
    next.store.markLibraryDirty();
    await next.store.autosaveToFolder();
    expect(await has("map/assets/M.jpg")).toBe(true);
  });

  it("the page closed between the opening of another library and the end of the old link", async () => {
    await deleteMapWithoutAccess();
    folder = await twin();
    unlock();
    vi.resetModules();
    (await import("./open-library.js")).openedLibrary("another");
    const { createBindingStore } = await import("./binding-store.svelte.js");
    const writeToFolder = vi.fn();
    const store = createBindingStore({ writeToFolder } as never);
    store.boot();
    await store.autosaveToFolder();
    expect(store.binding.kind).toBe("unbound");
    expect(writeToFolder).not.toHaveBeenCalled();
  });

  it("a tab that may not write leaves the list of the other tab alone", async () => {
    await deleteMapWithoutAccess();
    const before = new Map(stored);
    const reader = await start(whole, { mayWrite: false });
    reader.store.markAssetsDirty("map");
    reader.store.markExhibitRemoved("keep");
    await Promise.resolve();
    expect(new Map(stored)).toEqual(before);
  });
});

it("a list that cannot be stored is let go: the files stay, and the link still says that the folder is behind", async () => {
  lock();
  const set = localStorage.setItem.bind(localStorage);
  vi.spyOn(localStorage, "setItem").mockImplementation((k, v) => { if (v.includes("\"map\"")) throw new DOMException("full", "QuotaExceededError"); set(k, v); });
  const { store } = await start(withoutMap);
  isFull = true;
  store.markExhibitRemoved("map");
  await Promise.resolve(); // it keeps the list once for all that one click deletes
  await rest();
  isFull = false;
  vi.mocked(localStorage.setItem).mockRestore();
  unlock();
  const next = await start(withoutMap);
  expect(next.store.dirty).toBe(true);
  await next.store.autosaveToFolder();
  expect(await has("map/assets/M.jpg")).toBe(true);
  expect(next.store.dirty).toBe(false);
});

it("Undo during a write that then breaks: the next write does not delete the exhibit", async () => {
  unlock();
  const page = await start(withoutMap, { getAsset: unreadable });
  page.store.markExhibitRemoved("map");
  page.breaks = () => { page.lib = whole; page.store.markAssetsDirty("map"); };
  await page.store.autosaveToFolder();
  page.breaks = null;
  await page.store.autosaveToFolder();
  expect(page.store.dirty).toBe(false);
  expect(await has("map/assets/M.jpg")).toBe(true);
});

it("an exhibit with a new address leaves its old folder; a file of the author's stays there, and is named", async () => {
  unlock();
  const page = await start(library(KEEP, { ...MAP, slug: "atlas" }));
  const own = await (await (await folder.root()).getDirectory("map")).getFile("my notes.txt", { create: true }), w = await own.writable();
  await w.write("mine");
  await w.close();
  told.mockClear();
  page.store.markExhibitRemoved("map");
  page.store.markAssetsDirty("atlas");
  await page.store.autosaveToFolder();
  expect([await has("map/manifest.json"), await has("map/assets/M.jpg"), await has("map/my notes.txt"), await has("atlas/assets/M.jpg")]).toEqual([false, false, true, true]);
  expect(told).toHaveBeenCalledWith("This file stays in the folder “F”, because Archie did not make it: map/my notes.txt.", true, true, expect.any(Function));
  expect(page.store.dirty).toBe(false);
});
