// The bound folder against the library in the browser: what "Saved" may claim, and which copy may replace
// which. The binding store, its stored record, the save queue and the folder's token are real. Only the
// folder picker and the writer are stubbed.
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, asExhibitId, asLibraryId, publishLibrary, type Filesystem } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";

const h = vi.hoisted(() => ({
  /** The folders on disk, by reopen key. */
  disk: {} as Record<string, unknown>,
  picked: "docs",
  /** False = the browser gives access again only after a click. */
  allowed: true,
  asked: 0,
  canFolder: true,
}));
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen,
  folderSinkSupported: () => h.canFolder,
  pickFolderBinding: async () => ({ fs: h.disk[h.picked], name: h.picked, key: h.picked }),
  reopenFolderBinding: async (key: string, name: string, ask: boolean) => {
    if (ask) { h.asked++; h.allowed = true; }
    return h.allowed && h.disk[key] ? { fs: h.disk[key], name, key } : null;
  },
  forgetFolderBinding: async (key: string) => { delete h.disk[key]; },
  isSameFolder: async (a?: string, b?: string) => !!a && a === b,
}));

import { createBindingStore, type BindingDeps } from "./binding-store.svelte.js";
import { computeSafetyState } from "./safety-state.svelte.js";
import { readMirrorToken } from "./mirror-stamp.js";
import { LINK_FILE, forgetLinkForTests, storedLink } from "./link-record.js";
import { tellFolder } from "./moves.svelte.js";
import { forgetLibraryForTests, openedLibrary } from "./open-library.js";
import type { FolderWritePlan } from "./publish-flows.svelte.js";
import { resetSaveQueueForTests, saveStatus, setWriterGate } from "./save-queue.svelte.js";

const storage = stubLocalStorage();
const tell = vi.fn();
const settled = () => new Promise<void>((r) => setTimeout(r, 20));

/** One computer's Studio: its library is one text, and a folder write puts that text in the folder. */
function computer(over: Partial<BindingDeps> = {}) {
  const own = { text: "", record: new Map<string, string>(), disk: new MemoryFilesystem() };
  const writes: string[] = [];
  let hold: Promise<void> | null = null;
  const start = () => createBindingStore({
    flushExhibit: async () => {},
    writeToFolder: async (fs) => {
      const text = own.text, held = hold;
      hold = null;
      await held;
      const w = await (await (await fs.root()).getFile("text", { create: true })).writable();
      await w.write(text);
      await w.close();
      writes.push(text);
      return { receipt: null };
    },
    downloadProjectZip: async () => true,
    replaceProjectFrom: async () => ({ missing: [] }),
    openFile: async () => {}, library: () => ({}) as never, zipName: () => "lib.archie.zip",
    confirmReplace: async () => true, confirmHalf: async () => false,
    tell,
    ...over,
  });
  /** Its own store is the one that this page has. */
  const here = () => { forgetLinkForTests(); stubStore(own.disk); };
  here();
  let store = start();
  return {
    writes,
    disk: own.disk,
    get store() { return store; },
    edit(text: string) { own.text = text; store.touch(); store.markExhibitDirty("a"); },
    /** Close Studio and start it again. The library in the browser stays. */
    async restart() { await storedLink(); resetSaveQueueForTests(); here(); store = start(); await store.boot(); },
    /** The next folder write waits, with the text that it has read, until the returned function runs. */
    holdNextWrite() { let go!: () => void; hold = new Promise((r) => { go = r; }); return go; },
    /** This computer's own browser storage becomes the current one. */
    use() { here(); storage.clear(); for (const [k, v] of own.record) storage.set(k, v); },
    leave() { own.record = new Map(storage); },
    state: () => computeSafetyState({
      sessDirty: false, saveHealth: saveStatus.health, bindingKind: store.binding.kind, bindingDirty: store.dirty,
      bindingBusy: store.busy, bindingError: store.error, bindingStopped: store.stopped, hasRealWork: true,
    }),
  };
}
const inFolder = async (key = "docs") =>
  new TextDecoder().decode(await (await (await (h.disk[key] as Filesystem).root()).getFile("text")).readable());
async function libraryFolder(key: string, slugs: string[]): Promise<void> {
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, { id: asLibraryId("lib"), title: "L", exhibits: slugs.map((slug) => ({ id: asExhibitId(slug), slug, title: slug, objects: [] })) }, () => []);
  h.disk[key] = fs;
}

beforeEach(() => {
  storage.clear();
  resetSaveQueueForTests();
  forgetLibraryForTests();
  Object.assign(h, { disk: { docs: new MemoryFilesystem() }, picked: "docs", allowed: true, asked: 0, canFolder: true });
  tell.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("the first autosave after a restart leaves a folder that another computer changed, and a second Save wins", async () => {
  const laptop = computer(), desktop = computer();
  laptop.edit("laptop 1");
  await laptop.store.saveProject();
  laptop.leave();
  desktop.edit("desktop 1");
  await desktop.store.saveProject(); // its own storage: it picks the same folder
  laptop.use();

  await laptop.restart();
  laptop.edit("laptop 2");
  await laptop.store.autosaveToFolder();
  expect(await inFolder()).toBe("desktop 1");
  expect(laptop.store.error).toMatch(/changed outside Archie/);
  expect(laptop.state()).toBe("failed");
  laptop.store.dismissError();
  expect(laptop.state()).toBe("action-needed"); // not "Saving…": nothing is trying

  await laptop.store.saveProject();
  expect(await inFolder()).toBe("laptop 2");
  expect(laptop.state()).toBe("saved");
});

it("a Save that is the first to see the other computer's work stops too", async () => {
  const pc = computer();
  pc.edit("mine 1");
  await pc.store.saveProject();
  const other = computer();
  other.edit("theirs");
  pc.leave();
  await other.store.saveProject();
  pc.use();
  await pc.restart();
  pc.edit("mine 2");
  await pc.store.saveProject();
  expect(await inFolder()).toBe("theirs");
  expect(pc.store.error).toMatch(/changed outside Archie/);
  await pc.store.saveProject();
  expect(await inFolder()).toBe("mine 2");
});

it("a restart alone does not look like a change by someone else", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  pc.edit("2");
  await pc.store.autosaveToFolder();
  await pc.restart();
  pc.edit("3");
  await pc.store.autosaveToFolder();
  expect(await inFolder()).toBe("3");
  expect(pc.state()).toBe("saved");
});

it("a folder that did not take the new token is not mistaken for a changed one", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  const root = await (h.disk.docs as MemoryFilesystem).root();
  const real = root.getFile.bind(root);
  h.disk.docs = { root: async () => ({
    ...root, getDirectory: root.getDirectory.bind(root), remove: root.remove.bind(root), entries: root.entries.bind(root),
    getFile: (name: string, opts?: { create?: boolean }) => (opts?.create && name.startsWith(".archie") ? Promise.reject(new Error("full")) : real(name, opts)),
  }) };
  await pc.restart();
  for (const text of ["2", "3"]) { pc.edit(text); await pc.store.autosaveToFolder(); }
  expect(await inFolder()).toBe("3");
  expect(pc.store.error).toBeNull();
});

it("an autosave that began before a Save cannot put its older content over it", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  const release = pc.holdNextWrite();
  pc.edit("old");
  const autosave = pc.store.autosaveToFolder();
  await settled();
  pc.edit("new");
  const save = pc.store.saveProject();
  await settled();
  release();
  await Promise.all([autosave, save]);
  await settled();
  expect(await inFolder()).toBe("new");
  expect(pc.state()).toBe("saved");
});

it("an edit during a Save is written after it, and is not called saved before that", async () => {
  const pc = computer();
  pc.edit("1");
  const release = pc.holdNextWrite();
  const save = pc.store.saveProject();
  await settled();
  pc.edit("2");
  release();
  await save;
  expect(pc.store.dirty).toBe(true);
  await settled();
  expect(await inFolder()).toBe("2");
  expect(pc.state()).toBe("saved");
});

it("an edit during a zip download stays unsaved", async () => {
  h.canFolder = false;
  let during = () => {};
  const pc = computer({ downloadProjectZip: async () => { during(); return true; } });
  pc.edit("1");
  during = () => pc.edit("2");
  await pc.store.saveProject();
  expect(pc.state()).toBe("action-needed");
  during = () => {};
  await pc.store.saveProject();
  expect(pc.state()).toBe("saved");
});

it("what the flush stores goes into the same write, and starts no second one", async () => {
  const pc = computer({ flushExhibit: async () => { pc.edit("flushed"); void pc.store.autosaveToFolder(); } });
  pc.edit("1");
  await pc.store.saveProject();
  await settled();
  expect(pc.writes).toEqual(["flushed"]);
  pc.edit("2");
  await pc.store.autosaveToFolder();
  await settled();
  expect(pc.writes).toEqual(["flushed", "flushed"]);
});

for (const kind of ["folder", "zip"] as const) {
  it(`an edit that did not reach the ${kind} is still unsaved after a restart`, async () => {
    h.canFolder = kind === "folder";
    const pc = computer();
    pc.edit("1");
    await pc.store.saveProject();
    await pc.restart();
    expect(pc.store.dirty).toBe(false);
    pc.edit("2");
    await pc.restart();
    expect(pc.store.dirty).toBe(true);
    if (kind === "zip") { expect(pc.state()).toBe("action-needed"); return; }
    await pc.store.autosaveToFolder(); // what App asks at the start
    expect(await inFolder()).toBe("2");
    expect(pc.state()).toBe("saved");
  });
}

it("without permission autosave asks nothing and says that action is needed; the Save click repairs it", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  h.allowed = false;
  await pc.restart();
  expect(pc.state()).toBe("saved");
  pc.edit("2");
  await pc.store.autosaveToFolder();
  expect(h.asked).toBe(0);
  expect(pc.state()).toBe("action-needed");
  expect(await inFolder()).toBe("1");
  await pc.store.saveProject();
  expect(h.asked).toBe(1);
  expect(await inFolder()).toBe("2");
  expect(pc.state()).toBe("saved");
});

it("the Save click asks for the folder before it stores anything, while the browser still allows a question", async () => {
  const order: string[] = [];
  const pc = computer({ flushExhibit: async () => { order.push(`flush, asked ${h.asked}`); } });
  pc.edit("1");
  await pc.store.saveProject();
  h.allowed = false;
  await pc.restart();
  pc.edit("2");
  order.length = 0;
  await pc.store.saveProject();
  expect(order[0]).toBe("flush, asked 1");
});

it("a write that fails is loud and unsaved, and the next good one clears it", async () => {
  let fail = true;
  const pc = computer({ writeToFolder: async () => { if (fail) throw new Error("disk full"); return { receipt: null }; } });
  pc.edit("1");
  await pc.store.saveProject();
  expect(pc.state()).toBe("failed");
  expect(pc.store.dirty).toBe(true);
  fail = false;
  await pc.store.autosaveToFolder();
  expect(pc.state()).toBe("saved");
});

it("a tab that loses the writer role during a folder write stops there, and the tab that has it writes the folder", async () => {
  const old = computer(), next = computer();
  old.edit("1");
  await old.store.saveProject();
  const release = old.holdNextWrite();
  old.edit("old tab");
  const autosave = old.store.autosaveToFolder();
  await settled();
  let writes = false;
  setWriterGate(() => writes);
  release();
  await autosave;
  expect(await inFolder()).toBe("1");
  await old.store.saveProject();
  expect(await inFolder()).toBe("1");

  writes = true;
  next.store.boot(); // the same browser, so the same stored record
  expect(next.store.dirty).toBe(true);
  next.edit("new tab");
  await next.store.autosaveToFolder();
  expect(await inFolder()).toBe("new tab");
  expect(next.store.error).toBeNull();
});

it("a folder that is closed during its write is not called saved", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  const release = pc.holdNextWrite();
  pc.edit("2");
  const autosave = pc.store.autosaveToFolder();
  await settled();
  pc.store.closeProject();
  release();
  await autosave;
  expect(pc.store.binding).toEqual({ kind: "unbound" });
  expect(storage.has("archie.activeBinding.v1")).toBe(false); // no binding came back
  expect(pc.store.error).toBeNull();
});

it("a binding that an earlier version stored loads, and does not overwrite a folder it cannot check", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  await storedLink();
  await (await (await pc.disk.root()).getDirectory("archie-demo-project")).remove(LINK_FILE);
  storage.set("archie.activeBinding.v1", JSON.stringify({ kind: "folder", name: "docs", handleKey: "docs" }));
  await pc.restart();
  expect(pc.store.binding).toEqual({ kind: "folder", name: "docs", handleKey: "docs" });
  pc.edit("2");
  await pc.store.autosaveToFolder();
  expect(await inFolder()).toBe("1");
  await pc.store.saveProject();
  expect(await inFolder()).toBe("2");
});

it("the folder bound now cannot be forgotten", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  pc.store.forgetRecent(pc.store.recents[0]!);
  await pc.restart();
  pc.edit("2");
  await pc.store.autosaveToFolder();
  expect(await inFolder()).toBe("2");
});

for (const door of ["openProjectFolder", "openRecent"] as const) {
  it(`${door}: an open that fails says why, and work goes on as before`, async () => {
    await libraryFolder("other", ["x"]);
    const pc = computer({ replaceProjectFrom: async () => { throw new DOMException("the disk did not answer", "NotReadableError"); } });
    pc.edit("1");
    await pc.store.saveProject();
    tell.mockClear();
    h.picked = "other";
    await (door === "openRecent"
      ? pc.store.openRecent({ id: "other", kind: "folder", name: "other", reopenable: true, lastOpened: 0 }, () => {})
      : pc.store.openProjectFolder());
    expect(tell).toHaveBeenCalledExactlyOnceWith("Couldn't open “other”: the disk did not answer. Your library was not changed.");
    expect(pc.state()).toBe("saved");
    pc.edit("2");
    await pc.store.autosaveToFolder();
    expect(await inFolder()).toBe("2");
  });
}

it("a website that is opened is not bound to its folder: a save there would put earlier versions online", async () => {
  const fs = new MemoryFilesystem();
  await publishLibrary(fs, { id: asLibraryId("lib"), title: "L", exhibits: [] }, () => [], { presentOnly: true, getViewerBundle: async () => new Map([["archie-viewer.js", "x"]]) });
  h.disk.site = fs;
  const pc: ReturnType<typeof computer> = computer({ replaceProjectFrom: async () => { pc.store.closeProject(); return { missing: [] }; } });
  h.picked = "site";
  await pc.store.openProjectFolder();
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/copy of the website in “.*do not go to that folder/s));
  expect(pc.store.binding).toEqual({ kind: "unbound" });
});

it("a library that opened with gaps is not bound to its folder, so that no save takes the good copy", async () => {
  await libraryFolder("other", ["x"]);
  const pc: ReturnType<typeof computer> = computer({ replaceProjectFrom: async () => { pc.store.closeProject(); return { missing: ["x/assets/a.png", "x/assets/b.png"] }; } });
  pc.edit("1");
  await pc.store.saveProject();
  tell.mockClear();
  h.picked = "other";
  await pc.store.openProjectFolder();
  expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/2 media files .*are missing here.*not linked/s));
  expect(pc.store.binding).toEqual({ kind: "unbound" });
  pc.edit("2");
  await pc.store.autosaveToFolder();
  expect(await inFolder()).toBe("1"); // nor to the folder of the library before
});

it("a page that dies between the change of library and its binding does not save the new one over the old folder", async () => {
  const pc = computer();
  pc.edit("the old library");
  await pc.store.saveProject();
  openedLibrary("lib-new");
  await pc.restart();
  expect(pc.store.binding).toEqual({ kind: "unbound" });
  pc.edit("the new library");
  await pc.store.autosaveToFolder();
  expect(await inFolder()).toBe("the old library");
  await pc.store.saveProject(); // binds the new one
  await pc.restart();
  expect(pc.store.binding.kind).toBe("folder");
});

it("a disk that does not answer is not called a folder without a library", async () => {
  await libraryFolder("other", ["x"]);
  const root = await (h.disk.other as Filesystem).root();
  h.disk.other = { root: async () => ({ ...root, getFile: root.getFile.bind(root), entries: root.entries.bind(root), getDirectory: async () => { throw new DOMException("the disk did not answer", "NotReadableError"); } }) };
  const pc = computer();
  h.picked = "other";
  await pc.store.openProjectFolder();
  expect(tell).toHaveBeenCalledExactlyOnceWith("Couldn't open “other”: the disk did not answer. Your library was not changed.");
});

it("Close keeps the way back that Recents offers", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  await libraryFolder("docs", ["x"]);
  pc.store.closeProject();
  expect(pc.store.recents.map((r) => r.id)).toEqual(["docs"]);
  await pc.store.openRecent(pc.store.recents[0]!, () => {});
  expect(pc.store.binding.name).toBe("docs");
});

it("a folder that needs access again: Save asks for it and keeps the newer work of this browser", async () => {
  const pc = computer();
  pc.edit("1");
  await pc.store.saveProject();
  const folder = h.disk.docs;
  delete h.disk.docs; // moved, or its drive is not there
  await pc.restart();
  pc.edit("2");
  await pc.store.saveProject();
  h.disk.docs = folder;
  await pc.store.saveProject();
  expect(await inFolder()).toBe("2");
  expect(pc.state()).toBe("saved");
});

it("a replace waits for the write to the old folder, which would read the library as it changes", async () => {
  await libraryFolder("other", ["x"]);
  const order: string[] = [];
  const pc = computer({ replaceProjectFrom: async () => { order.push(`replace after ${pc.writes.length} writes`); return { missing: [] }; } });
  pc.edit("1");
  await pc.store.saveProject();
  const release = pc.holdNextWrite();
  pc.edit("2");
  const autosave = pc.store.autosaveToFolder();
  await settled();
  h.picked = "other";
  const open = pc.store.openProjectFolder();
  await settled();
  release();
  await Promise.all([autosave, open]);
  expect(order).toEqual(["replace after 2 writes"]);
  expect(await inFolder()).toBe("2");
  expect(pc.store.binding.name).toBe("other");
  expect(pc.state()).toBe("saved");
});

it("a folder changed between its opening and the first autosave is left alone", async () => {
  await libraryFolder("other", ["x"]);
  const { writeMirrorToken } = await import("./mirror-stamp.js");
  await writeMirrorToken(h.disk.other as Filesystem, "their first");
  const pc = computer();
  h.picked = "other";
  await pc.store.openProjectFolder();
  await writeMirrorToken(h.disk.other as Filesystem, "their second");
  pc.edit("mine");
  await pc.store.autosaveToFolder();
  expect(pc.writes).toEqual([]);
  expect(await readMirrorToken(h.disk.other as Filesystem)).toBe("their second");
});

/** Open the folder "other", and answer the question with "Save first". Resolves to what stood in the way. */
async function saveFirst(over: Partial<BindingDeps>, before: (pc: ReturnType<typeof computer>) => Promise<void> | void) {
  await libraryFolder("other", ["x"]);
  const problems: (string | null)[] = [];
  const pc: ReturnType<typeof computer> = computer({
    ...over,
    confirmReplace: async (_incoming, from) => { problems.push(await pc.store.saveBefore(from)); return pc.store.binding.saved === true; },
  });
  await before(pc);
  const openOther = () => pc.store.openRecent({ id: "other", kind: "folder", name: "other", reopenable: true, lastOpened: 0 }, () => {});
  await openOther();
  return { pc, problems, openOther };
}

it("Save first writes the last changes to the folder of this library, and the other one then opens", async () => {
  const replaceProjectFrom = vi.fn(async () => ({ missing: [] }));
  const { pc, problems } = await saveFirst({ replaceProjectFrom }, async (pc) => { pc.edit("1"); await pc.store.saveProject(); pc.edit("2"); });
  expect(problems).toEqual([null]);
  expect(await inFolder()).toBe("2");
  expect(replaceProjectFrom).toHaveBeenCalledOnce();
  expect(pc.store.binding.name).toBe("other");
  expect(pc.store.recents.map((r) => r.id)).toContain("docs"); // the way back
});

it("Save first never writes into the folder that is being opened", async () => {
  const replaceProjectFrom = vi.fn(async () => ({ missing: [] }));
  const { pc, problems } = await saveFirst({ replaceProjectFrom }, (pc) => { pc.edit("mine"); h.picked = "other"; });
  expect(problems).toEqual([expect.stringMatching(/“other” is the folder that you are opening/)]);
  expect(pc.writes).toEqual([]);
  expect(replaceProjectFrom).not.toHaveBeenCalled();
});

it("Save first asks for another folder when the library is linked to the one being opened", async () => {
  const { pc } = await saveFirst({}, async (pc) => { h.picked = "other"; pc.edit("1"); await pc.store.saveProject(); pc.edit("2"); await libraryFolder("other", ["x"]); h.picked = "docs"; });
  expect(await inFolder("docs")).toBe("2");
  expect(pc.writes).toEqual(["1", "2"]);
});

it("Cancel while Save first still writes leaves Save and autosave usable afterwards", async () => {
  await libraryFolder("other", ["x"]);
  let saving!: Promise<string | null>;
  const pc: ReturnType<typeof computer> = computer({ confirmReplace: async (_incoming, from) => { saving = pc.store.saveBefore(from); return false; } });
  pc.edit("1");
  await pc.store.saveProject();
  pc.edit("2");
  const finishWrite = pc.holdNextWrite();
  await pc.store.openRecent({ id: "other", kind: "folder", name: "other", reopenable: true, lastOpened: 0 }, () => {});
  expect(pc.store.busy).toBe(true); // the write still runs
  finishWrite();
  await saving;
  expect(pc.store.busy).toBe(false);
  pc.edit("3");
  await pc.store.autosaveToFolder();
  expect(await inFolder()).toBe("3");
});

it("a move or a turn that a start ends is an edit: it does not go over what another computer saved, and an overwrite deletes nothing", async () => {
  const plans: FolderWritePlan[] = [];
  const pc = computer({ writeToFolder: async (fs, plan) => {
    plans.push(plan!);
    const w = await (await (await fs.root()).getFile("text", { create: true })).writable();
    await w.write("mine");
    await w.close();
    return { receipt: null };
  } });
  pc.edit("mine");
  await pc.store.saveProject();
  pc.leave();
  const other = computer();
  other.edit("theirs");
  await other.store.saveProject();
  pc.use();
  const remembered = storage.get("archie.activeBinding.v1");
  expect(remembered).toBeDefined();
  await pc.restart();
  tellFolder(pc.store, { changed: ["post"], filled: ["post"], left: [{ slug: "letters" }] }); // the move
  pc.store.markExhibitDirty("post"); // the turn
  await settled();
  expect(await inFolder()).toBe("theirs"); // to mark is not to write
  await pc.store.autosaveToFolder();
  expect(await inFolder()).toBe("theirs");
  expect(pc.store.stopped).toBe("changed");
  expect(plans).toHaveLength(1);
  const token = (text: string | undefined) => (JSON.parse(text!) as { mirrorToken?: string }).mirrorToken;
  expect(token(storage.get("archie.activeBinding.v1"))).toBe(token(remembered));

  await pc.store.saveProject(); // the person was told
  expect(await inFolder()).toBe("mine");
  expect(plans[1]!.removedExhibits).toEqual([]);
});
