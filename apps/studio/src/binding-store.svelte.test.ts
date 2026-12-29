import { describe, it, expect, vi, beforeEach } from "vitest";
import { MemoryFilesystem, asExhibitId, asLibraryId, collectFiles, publishLibrary, type Filesystem, type Library } from "@render/core";
import { makeStampFs } from "./fake-stamp-fs.js";

// Guard the incremental folder-mirror dirty-set (spike-0002): the scope/removals a mirror drains, that a
// FAILED write retains for retry, and that the first mirror of a session resyncs BUT still prunes removals.
// Mock the platform seams (binding descriptor persistence + folder backend) so no OPFS/IndexedDB loads; the
// save queue is the real pure singleton (reset between tests).
const loadLastBinding = vi.fn();
vi.mock("./binding.js", () => ({
  loadRecents: () => [],
  saveRecents: () => {},
  loadLastBinding,
  saveLastBinding: () => {},
  subscribeRecents: () => () => {},
}));
const reopenFolderBinding = vi.fn();
const pickFolderBinding = vi.fn();
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen,
  folderSinkSupported: () => true,
  pickFolderBinding,
  reopenFolderBinding,
  forgetFolderBinding: () => {},
}));

const { createBindingStore } = await import("./binding-store.svelte.js");
const { resetSaveQueueForTests } = await import("./save-queue.svelte.js");
type FolderWritePlan = import("./publish-flows.svelte.js").FolderWritePlan;
type FolderReceipt = import("./publish-flows.svelte.js").FolderReceipt;

const written = { receipt: { base: "", tier: "archival", fullWrites: 1, marker: "{}" } as FolderReceipt };

const fakeFs = { root: async () => ({}) } as never; // never actually written — writeToFolder is a spy

const flush = () => new Promise<void>((r) => setTimeout(r, 0)); // drain the save-queue microtasks

function makeStore(over: { flushExhibit?: () => Promise<void> } = {}) {
  const writeToFolder = vi.fn(async (_fs: unknown, _plan?: FolderWritePlan) => written);
  const store = createBindingStore({
    flushExhibit: over.flushExhibit ?? (async () => {}),
    writeToFolder,
    downloadProjectZip: async () => true,
    replaceProjectFrom: async () => ({ missing: [] }),
    openFile: async () => {}, library: () => ({}) as never, zipName: () => "lib.archie.zip", confirmReplace: async () => true, confirmHalf: async () => false, tell: () => {},
  });
  return { store, writeToFolder };
}
/** Establish a resynced folder binding via Save As (unbound → folder), so the NEXT mirror goes incremental. */
async function bindResynced(store: ReturnType<typeof makeStore>["store"]) {
  pickFolderBinding.mockResolvedValueOnce({ fs: fakeFs, name: "Docs", key: "k" });
  await store.saveProject();
}

describe("binding store — incremental folder mirror dirty-set (spike-0002)", () => {
  beforeEach(() => {
    resetSaveQueueForTests();
    loadLastBinding.mockReturnValue({ kind: "unbound" });
    reopenFolderBinding.mockReset();
    pickFolderBinding.mockReset();
  });

  it("a deletion made BEFORE any folder was bound never reaches the folder picked later", async () => {
    // The picked folder can hold the user's own `photos` directory; Archie never wrote anything there.
    const { store, writeToFolder } = makeStore();
    store.markExhibitRemoved("photos");
    store.markObjectRemoved("p", "o1", "photo.jpg");
    await bindResynced(store);
    expect(writeToFolder).toHaveBeenCalledTimes(1);
    const plan = writeToFolder.mock.calls[0]![1];
    expect(plan?.removedExhibits ?? []).toEqual([]);
    expect(plan?.removedObjects ?? []).toEqual([]);
  });

  it("drains the changed images + removals into ONE write, then clears it", async () => {
    const { store, writeToFolder } = makeStore();
    await bindResynced(store);
    expect(writeToFolder).toHaveBeenCalledTimes(1); // the Save-As full write
    writeToFolder.mockClear();

    store.markExhibitDirty("p");
    store.markAssetsDirty("q");
    store.markObjectRemoved("p", "o1", "photo.jpg");
    await store.autosaveToFolder();

    expect(writeToFolder).toHaveBeenCalledTimes(1);
    const plan = writeToFolder.mock.calls[0]![1]!;
    expect(plan.reuse!.receipt).toEqual(written.receipt);
    expect([...plan.reuse!.reassets]).toEqual(["q"]);
    expect(plan.removedObjects).toEqual([{ slug: "p", objId: "o1", assetName: "photo.jpg" }]);

    // Dirt cleared on success → a second trigger with nothing new is a no-op.
    writeToFolder.mockClear();
    await store.autosaveToFolder();
    expect(writeToFolder).not.toHaveBeenCalled();
  });

  it("asks again for a removal that waits until the new place is written", async () => {
    const { store, writeToFolder } = makeStore();
    await bindResynced(store);
    store.markExhibitRemoved("old");
    store.markObjectRemoved("p", "o1");
    writeToFolder.mockResolvedValueOnce({ ...written, waiting: [{ slug: "old" }] } as never);
    await store.autosaveToFolder();
    store.markExhibitDirty("p");
    await store.autosaveToFolder();
    const plan = writeToFolder.mock.lastCall![1]!;
    expect(plan.removedExhibits).toEqual(["old"]);
    expect(plan.removedObjects).toEqual([]);
  });

  it("flushes the current exhibit before the Save boundary writes the folder", async () => {
    let flushed = false;
    const { store, writeToFolder } = makeStore({ flushExhibit: async () => { flushed = true; } });
    pickFolderBinding.mockResolvedValueOnce({ fs: fakeFs, name: "Docs", key: "k" });
    writeToFolder.mockImplementationOnce(async () => { expect(flushed).toBe(true); return written; });
    await store.saveProject();
    expect(flushed).toBe(true);
  });

  it("RETAINS the scope on a failed write and retries it on the next trigger (never drops a save)", async () => {
    const { store, writeToFolder } = makeStore();
    await bindResynced(store);
    writeToFolder.mockClear();
    // Issue 25 row (d): a failed write now DROPS the cached handle, so the retry re-acquires — mock it.
    reopenFolderBinding.mockResolvedValue({ fs: fakeFs, name: "Docs", key: "k" });

    writeToFolder.mockRejectedValueOnce(new Error("disk full"));
    store.markAssetsDirty("p");
    await store.autosaveToFolder(); // fails → scope retained, handle invalidated
    await flush();

    writeToFolder.mockClear();
    await store.autosaveToFolder(); // retry (re-acquires the folder first)
    expect(writeToFolder).toHaveBeenCalledTimes(1);
    expect([...writeToFolder.mock.calls[0]![1]!.reuse!.reassets]).toEqual(["p"]);
  });

  it("invalidates the cached folderFs on a write failure and surfaces reopen guidance (row d)", async () => {
    const { store, writeToFolder } = makeStore();
    await bindResynced(store);
    writeToFolder.mockClear();

    writeToFolder.mockRejectedValueOnce(new Error("NotFoundError: folder moved"));
    store.markExhibitDirty("p");
    await store.autosaveToFolder(); // fails
    await flush();

    // The card names the folder, and an act that keeps the work here. To open the folder again would replace it.
    expect(store.error).toContain("Try again");
    expect(store.error).not.toMatch(/open/i);
    expect(store.error).toContain("Docs");

    // The dead handle was dropped: the next trigger RE-ACQUIRES (reopenFolderBinding) rather than
    // reusing the cached fs. Prove it by leaving reacquisition failing → no blind write on the dead handle.
    reopenFolderBinding.mockResolvedValueOnce(null);
    writeToFolder.mockClear();
    await store.autosaveToFolder();
    expect(reopenFolderBinding).toHaveBeenCalled();
    expect(writeToFolder).not.toHaveBeenCalled(); // re-acquire failed → nothing written to a dead handle
  });

  it("an explicit Save preserves dirt that accrues DURING the in-flight full write", async () => {
    const { store, writeToFolder } = makeStore();
    // The full write marks a new edit mid-flight (model mutations aren't blocked by s.busy).
    writeToFolder.mockImplementationOnce(async () => { store.markAssetsDirty("midflight"); return written; });
    pickFolderBinding.mockResolvedValueOnce({ fs: fakeFs, name: "Docs", key: "k" });
    await store.saveProject();

    // That edit must survive the Save (not wiped by a wholesale reset) → an autosave follows and mirrors it.
    await flush();
    expect(writeToFolder).toHaveBeenCalledTimes(2);
    expect([...writeToFolder.mock.calls[1]![1]!.reuse!.reassets]).toEqual(["midflight"]);
  });

  it("detects an EXTERNAL folder change before an incremental mirror and pauses instead of overwriting blind (row c)", async () => {
    const { store, writeToFolder } = makeStore();
    const stamp = makeStampFs();
    // Save As onto the stamp-backed folder → a full write establishes generation token T1.
    pickFolderBinding.mockResolvedValueOnce({ fs: stamp.fs, name: "Docs", key: "k" });
    await store.saveProject();
    const t1 = stamp.currentToken();
    expect(t1).not.toBeNull(); // Archie stamped the folder
    writeToFolder.mockClear();

    // A SECOND writer (another Archie window / a sync tool) rewrites the folder's token.
    stamp.externalWrite();

    // The next incremental mirror must NOT blind-overwrite — it detects the mismatch and pauses.
    store.markExhibitDirty("p");
    await store.autosaveToFolder();
    expect(writeToFolder).not.toHaveBeenCalled(); // no blind incremental write
    expect(store.stopped).toBe("changed");
    expect(store.error).toContain("changed outside Archie");

    // Resolution "mine wins": an explicit Save overwrites the folder + re-stamps + clears the block,
    // and the retained dirt is written (the full write covers exhibit "p").
    await store.saveProject();
    expect(writeToFolder).toHaveBeenCalled();
    expect(store.stopped).toBeNull();
    expect(store.error).toBeNull();
    expect(stamp.currentToken()).not.toBe("external-writer-token"); // Archie reclaimed the folder
  });

  it("first mirror of a session RESYNCS (full write) but still prunes a pending removal", async () => {
    const { store, writeToFolder } = makeStore();
    loadLastBinding.mockReturnValue({ kind: "folder", name: "Docs", handleKey: "k" });
    reopenFolderBinding.mockResolvedValue({ fs: fakeFs, name: "Docs", key: "k" });
    store.boot(); // restores a folder binding, but folderResynced starts false

    store.markExhibitRemoved("gone");
    await store.autosaveToFolder();

    expect(writeToFolder).toHaveBeenCalledTimes(1);
    const plan = writeToFolder.mock.calls[0]![1]!;
    expect(plan.reuse).toBeUndefined(); // FULL write
    expect(plan.removedExhibits).toEqual(["gone"]); // …but the removal still prunes
  });

  it("a linked folder saved by a newer Archie: every door says so, and the folder keeps its bytes", async () => {
    const fs = new MemoryFilesystem();
    const library: Library = { id: asLibraryId("lib"), title: "Lib", exhibits: [{ id: asExhibitId("ex"), slug: "a", title: "A", objects: [] }] };
    await publishLibrary(fs, library, () => []);
    const w = await (await (await fs.root()).getFile("archie.json")).writable();
    await w.write(JSON.stringify({ format: "archie-library", version: 2 }));
    await w.close();
    const before = await collectFiles(await fs.root());
    const replaceProjectFrom = vi.fn(async () => ({ missing: [] }));
    const tell = vi.fn();
    const store = createBindingStore({
      flushExhibit: async () => {},
      writeToFolder: async (sink: Filesystem) => { await publishLibrary(sink, library, () => []); return { receipt: null }; },
      downloadProjectZip: async () => true, replaceProjectFrom, openFile: async () => {}, library: () => ({}) as never, zipName: () => "lib.archie.zip", confirmReplace: async () => true, confirmHalf: async () => false, tell,
    });
    loadLastBinding.mockReturnValue({ kind: "folder", name: "Docs", handleKey: "k" });
    reopenFolderBinding.mockResolvedValue({ fs, name: "Docs", key: "k" });
    pickFolderBinding.mockResolvedValue({ fs, name: "Docs", key: "k" });
    store.boot();
    const newer = /newer version of Archie.*Update Archie, or reload the page/;

    await store.autosaveToFolder();
    expect(store.error).toMatch(newer);
    store.dismissError();
    await store.saveProject();
    expect(store.error).toMatch(newer);
    store.dismissError();
    await store.openRecent({ id: "k", kind: "folder", name: "Docs", reopenable: true, lastOpened: 0 }, () => {});
    expect(tell).toHaveBeenLastCalledWith(expect.stringMatching(newer));
    await store.openProjectFolder();
    expect(tell).toHaveBeenCalledTimes(2);

    expect(replaceProjectFrom).not.toHaveBeenCalled();
    expect(await collectFiles(await fs.root())).toEqual(before);
  });
});
