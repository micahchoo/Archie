// A library edit that was not stored when its page closed. Each `page()` has its own copy of the modules, as
// each tab does; the store and localStorage are shared.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";

vi.setConfig({ testTimeout: 30_000 }); // every page loads the modules again
const LIBRARY = "archie-demo-project/library.json";
let opfs: ReturnType<typeof stubOpfs>;
let storage: Map<string, string>;
beforeEach(() => {
  vi.useFakeTimers(); // no save that waits for a pause starts by itself
  opfs = stubOpfs();
  storage = stubLocalStorage();
  opfs.put(LIBRARY, JSON.stringify({ title: "Stored", exhibits: [] }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

const stored = () => (JSON.parse(opfs.text(LIBRARY)!) as LibraryMeta).title;

/** Start Studio in a new tab, as App does. */
async function page({ writes = true } = {}) {
  vi.resetModules();
  const { createLibraryStore } = await import("./library-meta.svelte.js");
  const { bootLibrary } = await import("./library-boot.js");
  const { setWriterGate } = await import("./save-queue.svelte.js");
  const store = await import("./store.js");
  setWriterGate(() => writes);
  const lib = createLibraryStore({ exhibits: [] });
  const install = vi.fn((meta: LibraryMeta) => lib.setMeta(meta));
  expect(await bootLibrary({ defaults: [], install, persist: () => lib.persist() })).toBeNull();
  expect(install).toHaveBeenCalledTimes(1); // the person never sees the library without the edit
  return { lib, store, type: (title: string) => lib.patchLibrary({ title }), title: () => lib.meta.title };
}
/** Hold the next write of library.json just before it lands. */
function holdWrite(landed: boolean) {
  const { getDirectory } = navigator.storage;
  let reached!: () => void;
  const atClose = new Promise<void>((r) => { reached = r; });
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => {
    const wrap = (dir: any): any => ({ ...dir, [Symbol.asyncIterator]: () => dir[Symbol.asyncIterator](),
      getDirectoryHandle: async (...a: any[]) => wrap(await dir.getDirectoryHandle(...a)),
      getFileHandle: async (...a: any[]) => { const f = await dir.getFileHandle(...a); return { ...f, createWritable: async () => { const w = await f.createWritable(); return { ...w, close: async () => { if (landed) await w.close(); reached(); await new Promise(() => {}); } }; } }; } });
    return wrap(await getDirectory.call(navigator.storage));
  } } });
  return { atClose, release: () => vi.stubGlobal("navigator", { storage: { getDirectory } }) };
}

it("an edit that was not stored is on screen and in the store after the next start", async () => {
  const a = await page();
  a.type("Typed at the end");
  a.lib.parkUnsaved();
  expect(stored()).toBe("Stored");
  const b = await page();
  expect([b.title(), stored(), storage.size]).toEqual(["Typed at the end", "Typed at the end", 0]);
});

it("a page with nothing unsaved parks nothing, and a save lets the parked edit go", async () => {
  const a = await page();
  a.lib.parkUnsaved();
  expect(storage.size).toBe(0);
  a.type("Hidden, then saved");
  a.lib.parkUnsaved();
  expect(storage.size).toBe(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect([stored(), storage.size]).toEqual(["Hidden, then saved", 0]);
  a.lib.parkUnsaved();
  expect(storage.size).toBe(0);
});

it("a read-only tab neither shows, stores nor drops it", async () => {
  const a = await page();
  a.type("Typed at the end");
  a.lib.parkUnsaved();
  const reader = await page({ writes: false });
  expect([reader.title(), stored(), storage.size]).toEqual(["Stored", "Stored", 1]);
  expect((await page()).title()).toBe("Typed at the end");
});

it("it never replaces what another tab stored since, whether that tab parked before or after", async () => {
  const a = await page();
  a.type("Old tab");
  const b = await page(); // it took over
  b.type("Newer");
  await b.lib.persist();
  a.lib.parkUnsaved(); // and only now does the old tab learn of it
  expect((await page()).title()).toBe("Newer");
  expect([stored(), storage.size]).toEqual(["Newer", 0]);
});

it("it never replaces a later save of a page that crashed before it could drop the parked edit", async () => {
  const a = await page();
  a.type("Parked");
  a.lib.parkUnsaved();
  const parked = new Map(storage);
  a.type("Later");
  await a.lib.persist();
  parked.forEach((value, key) => storage.set(key, value));
  expect((await page()).title()).toBe("Later");
});

it("it does not reach a library that was opened in place of the old one", async () => {
  const a = await page();
  a.type("Edit of the old library");
  a.lib.parkUnsaved();
  const parked = new Map(storage);
  await a.store.resetIdSchemeState(); // the first step of a replace
  a.type("Typed while the other library lands");
  a.lib.parkUnsaved();
  expect(storage).toEqual(parked); // nothing is parked over a store that is changing
  a.lib.setMeta({ title: "Opened", exhibits: [] });
  await a.lib.persist();
  expect(storage.size).toBe(0);
  parked.forEach((value, key) => storage.set(key, value));
  expect((await page()).title()).toBe("Opened");
});

for (const landed of [true, false]) {
  it(`an edit made during a save is kept when the page closes and that save ${landed ? "landed" : "did not land"}`, async () => {
    const a = await page();
    const held = holdWrite(landed);
    a.type("First");
    void a.lib.persist();
    await held.atClose;
    a.type("Second");
    a.lib.parkUnsaved();
    held.release();
    expect(stored()).toBe(landed ? "First" : "Stored");
    expect((await page()).title()).toBe("Second");
  });
}

it("a save that ends after a newer edit was parked leaves that edit parked", async () => {
  const a = await page();
  a.type("First");
  const saved = a.lib.persist();
  while (opfs.text(LIBRARY)!.includes("Stored")) await Promise.resolve();
  a.type("Second");
  a.lib.parkUnsaved();
  await saved;
  expect((await page()).title()).toBe("Second");
});

it("a full localStorage loses the edit and nothing else", async () => {
  const a = await page();
  a.type("Fits");
  a.lib.parkUnsaved();
  a.type("Does not fit");
  localStorage.setItem = () => { throw new DOMException("full", "QuotaExceededError"); };
  a.lib.parkUnsaved();
  expect((await page()).title()).toBe("Fits"); // the newest edit that could be parked
});

it("an edit that cannot be stored at the start stays parked for the next one", async () => {
  const a = await page();
  a.type("Typed at the end");
  a.lib.parkUnsaved();
  const { getDirectory } = navigator.storage;
  vi.spyOn(console, "error").mockImplementation(() => {});
  const held = opfs.text(LIBRARY)!;
  const full = (dir: any): any => ({ ...dir, [Symbol.asyncIterator]: () => dir[Symbol.asyncIterator](),
    getDirectoryHandle: async (...x: any[]) => full(await dir.getDirectoryHandle(...x)),
    getFileHandle: async (...x: any[]) => ({ ...(await dir.getFileHandle(...x)), createWritable: async () => { throw new DOMException("full", "QuotaExceededError"); } }) });
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => full(await getDirectory.call(navigator.storage)) } });
  await page();
  expect([opfs.text(LIBRARY), storage.size]).toEqual([held, 1]);
  vi.stubGlobal("navigator", { storage: { getDirectory } });
  expect((await page()).title()).toBe("Typed at the end");
});
