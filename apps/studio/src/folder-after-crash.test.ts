// A browser that dies at any moment of an edit, with a library that is linked to a folder. What the next start says of
// the folder must be true, the folder must still open, and it must get the edit without a question.
// Real here: the store, the link's record, the save queue, the writer of the folder. A death is every change to a disk
// after the Nth that does not happen, and localStorage as it was before the edit: Chromium writes that late.
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, copyTree, loadLibrary, publishLibrary, type Filesystem, type Library } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 20_000 });
let local = new Map<string, string>();
let folder: Filesystem, granted: Filesystem;
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen, folderSinkSupported: () => true, forgetFolderBinding: async () => {}, isSameFolder: async () => false,
  pickFolderBinding: async () => ({ fs: granted, name: "F", key: "k" }), reopenFolderBinding: async () => ({ fs: granted, name: "F", key: "k" }),
}));

const item = (id: string) => ({ id, label: id, source: `/assets/${id}.jpg`, width: 10, height: 10 });
const exhibit = (slug: string, title: string, ...ids: string[]) => ({ id: `ex-${slug}`, slug, title, objects: ids.map(item) });
const lib = (title: string, ...exhibits: ReturnType<typeof exhibit>[]) => ({ id: "lib", title, exhibits });
const BEFORE = lib("L", exhibit("a", "Alpha", "A1", "A2"), exhibit("b", "Beta", "B1"));
type Lib = typeof BEFORE;
type Page = Awaited<ReturnType<typeof start>>;

const told: string[] = [];
let rest: () => Promise<unknown> = () => Promise.resolve();
/** A page of Studio over the two disks. `alive` is asked before each change of one. */
async function start(disk: Filesystem, alive: (change: string) => void | Promise<void>) {
  await rest(); // the disks are globals: a page before this one may not write to these
  vi.resetModules();
  stubStore(watchedFs(disk, alive));
  granted = watchedFs(folder, alive);
  const { loadLibraryMeta, saveLibraryMeta } = await import("./store.js");
  const { createBindingStore } = await import("./binding-store.svelte.js");
  const { computeSafetyState } = await import("./safety-state.svelte.js");
  const { saveStatus } = await import("./save-queue.svelte.js");
  rest = (await import("./link-record.js")).storedLink; // resolves after the writes of the link
  const page = { meta: (await loadLibraryMeta().catch(() => null)) as Lib | null };
  const store = createBindingStore({
    flushExhibit: async () => {},
    writeToFolder: async (fs, plan) => {
      await publishLibrary(fs, page.meta as unknown as Library, () => [], { getAsset: async () => new Blob(["img"]), ...plan });
      return { receipt: null };
    },
    downloadProjectZip: async () => true, replaceProjectFrom: async () => ({ missing: [] }),
    openFile: async () => {}, library: () => ({}) as never, zipName: () => "l", confirmReplace: async () => true, tell: (t) => { told.push(t); },
  });
  await store.boot();
  return Object.assign(page, {
    store,
    /** What App does: mark, store, then write the folder. */
    async edit(next: Lib, mark: () => void = store.markLibraryDirty) {
      page.meta = next;
      mark();
      await saveLibraryMeta(next as never);
      store.touch();
      await store.autosaveToFolder();
    },
    says: () => computeSafetyState({
      sessDirty: false, saveHealth: saveStatus.health, bindingKind: store.binding.kind, bindingDirty: store.dirty,
      bindingBusy: store.busy, bindingError: store.error, bindingStopped: store.stopped, hasRealWork: true,
    }),
  });
}
const always = () => {};
const files = async (fs: Filesystem, path = "") => {
  const out: string[] = [];
  let dir = await fs.root();
  for (const name of path.split("/").filter(Boolean)) dir = await dir.getDirectory(name);
  const walk = async (d: typeof dir, at: string): Promise<void> => { for await (const { name, kind } of d.entries()) kind === "directory" ? await walk(await d.getDirectory(name), `${at}${name}/`) : out.push(at + name); };
  await walk(dir, "");
  return out.sort();
};
const inFolder = async () => {
  const { library } = await loadLibrary(folder);
  return JSON.stringify([library.title, ...library.exhibits.map((e) => [e.slug, e.title, ...e.objects.map((o) => o.id)])]);
};
const asText = (l: Lib) => JSON.stringify([l.title, ...l.exhibits.map((e) => [e.slug, e.title, ...e.objects.map((o) => o.id)])]);
async function copyOf(fs: Filesystem): Promise<Filesystem> { const to = new MemoryFilesystem(); await copyTree(fs, to); return to; }

let store0: Filesystem, folder0: Filesystem, local0: [string, string][];
beforeEach(async () => {
  told.length = 0;
  for (const level of ["error", "warn"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  local = stubLocalStorage(new Map());
  store0 = new MemoryFilesystem(); folder = new MemoryFilesystem();
  const page = await start(store0, always);
  await page.edit(BEFORE);
  await page.store.saveProject();
  expect(page.says()).toBe("saved");
  await rest();
  folder0 = folder; local0 = [...local];
});

/** `act`, on a browser that dies before its Nth change of a disk, for each N until it lives. */
async function atEachMoment(act: (page: Page) => Promise<void>, check: (disk: Filesystem, at: string) => Promise<void>): Promise<number> {
  for (let n = 0; ; n++) {
    local = stubLocalStorage(new Map(local0));
    const disk = await copyOf(store0);
    folder = await copyOf(folder0);
    let changes = 0, last = "";
    const page = await start(disk, (change) => { if (changes++ >= n) throw new Error(`dead before ${change}`); last = change; });
    await act(page).catch(() => {});
    await rest();
    if (changes <= n) return n;
    local = stubLocalStorage(new Map(local0));
    await check(disk, `after ${n} changes, the last one ${last}`);
  }
}

const EDITS: Record<string, { next: Lib; mark?: (p: Page) => () => void }> = {
  "a title": { next: { ...BEFORE, title: "New title" } },
  "a new item": { next: lib("L", exhibit("a", "Alpha", "A1", "A2", "A3"), BEFORE.exhibits[1]!), mark: (p) => () => p.store.markAssetsDirty("a") },
  "a deleted item": { next: lib("L", exhibit("a", "Alpha", "A1"), BEFORE.exhibits[1]!), mark: (p) => () => p.store.markObjectRemoved("a", "A2", "A2.jpg") },
  "a deleted exhibit": { next: lib("L", BEFORE.exhibits[0]!), mark: (p) => () => p.store.markExhibitRemoved("b") },
};
for (const [name, { next, mark }] of Object.entries(EDITS)) {
  it(`${name}: whenever the browser dies, the next start tells the truth about the folder and completes it`, async () => {
    let behind = 0;
    const moments = await atEachMoment((p) => p.edit(next, mark?.(p)), async (disk, at) => {
      const folderHad = await inFolder().catch((e: unknown) => `cannot be opened: ${String(e)}`);
      expect([asText(BEFORE), asText(next)], at).toContain(folderHad); // it opens, and it is no mixture
      const page = await start(disk, always);
      const stored = asText(page.meta!);
      if (page.says() === "saved") expect(folderHad, at).toBe(stored); else behind++;
      await page.store.autosaveToFolder(); // what App asks at the start
      expect([page.store.error, page.says(), await inFolder()], at).toEqual([null, "saved", stored]);
      if (stored === asText(next)) {
        if (name === "a deleted item") expect((await files(folder, "a")).filter((f) => f.includes("A2")), at).toEqual([]);
        if (name === "a deleted exhibit") expect((await files(folder)).filter((f) => f.startsWith("b/")), at).toEqual([]);
      }
    });
    expect(moments).toBeGreaterThan(12); // it did die in each of the two disks; an autosave writes only what the folder has not
    expect(behind).toBeGreaterThan(10);
  });
}

it("the first save of a library: the next start knows the folder and completes the save, and another browser is told that it stopped", async () => {
  // Not linked yet, and an empty folder.
  local = stubLocalStorage(new Map()); local0 = []; folder0 = new MemoryFilesystem(); store0 = new MemoryFilesystem();
  const first = await start(store0, always);
  await first.edit(BEFORE);
  let stopped = 0;
  await atEachMoment((p) => p.store.saveProject(), async (disk, at) => {
    const page = await start(disk, always);
    if ((await files(folder)).length === 0 && page.store.binding.kind === "unbound") return; // nothing began
    expect(page.store.binding.kind, at).toBe("folder");
    if (await inFolder().then(() => false, () => true) && (await files(folder)).includes("archie-files-new.json")) {
      stopped++;
      told.length = 0;
      local = stubLocalStorage(new Map());
      const other = await start(new MemoryFilesystem(), always);
      await other.store.openProjectFolder();
      expect(told, at).toEqual([expect.stringMatching(/stopped before it was complete.*browser that saved it/)]);
    }
    local = stubLocalStorage(new Map());
    const again = await start(disk, always);
    await again.store.autosaveToFolder();
    expect([again.store.error, again.says(), await inFolder()], at).toEqual([null, "saved", asText(BEFORE)]);
  });
  expect(stopped).toBeGreaterThan(3);
});

it("a first save over a folder that a person chose, with a save of another library in it: the next start completes it, and does not ask", async () => {
  // `folder0` has the save of the first browser; this one is another browser.
  local = stubLocalStorage(new Map()); store0 = new MemoryFilesystem();
  await (await start(store0, always)).edit({ ...BEFORE, title: "Ours" });
  await rest();
  local0 = [...local];
  await atEachMoment((p) => p.store.saveProject(), async (disk, at) => {
    const page = await start(disk, always);
    if (page.store.binding.kind === "unbound") return; // nothing began
    await page.store.autosaveToFolder();
    expect([page.store.error, page.says(), await inFolder()], at).toEqual([null, "saved", asText({ ...BEFORE, title: "Ours" })]);
  });
});

it("after such a death, a folder that another computer saved to is left alone, and Archie asks", async () => {
  const { writeMirrorToken } = await import("./mirror-stamp.js");
  await atEachMoment((p) => p.edit({ ...BEFORE, title: "Mine" }), async (disk, at) => {
    await publishLibrary(folder, { ...BEFORE, title: "Theirs" } as unknown as Library, () => [], { getAsset: async () => new Blob(["img"]) });
    await writeMirrorToken(folder, "their token");
    const page = await start(disk, always);
    await page.edit({ ...page.meta!, title: "Mine too" });
    expect(await inFolder(), at).toContain("Theirs");
    expect(page.store.error, at).toMatch(/changed outside Archie/);
  });
});

it("a start without an edit writes nothing, and keystrokes write no more than the first one", async () => {
  const changes: string[] = [];
  const page = await start(store0, (change) => { changes.push(change); });
  await page.store.autosaveToFolder();
  expect(page.says()).toBe("saved");
  expect(changes).toEqual([]);
  for (let i = 0; i < 50; i++) page.store.markLibraryDirty();
  await vi.waitFor(() => expect(changes.length).toBeGreaterThan(0));
  await new Promise((r) => setTimeout(r, 20));
  expect(changes.filter((c) => c.startsWith("fill"))).toHaveLength(1);
});

it("a change that no part of Archie told is one too", async () => {
  const page = await start(store0, always);
  expect(page.says()).toBe("saved");
  await (await import("./store.js")).saveLibraryMeta({ ...BEFORE, title: "Quiet" } as never);
  expect(page.store.dirty).toBe(true);
  expect((await start(store0, always)).store.dirty).toBe(true);
});

it("what Archie notes for itself in library.json does not make the folder behind", async () => {
  const page = await start(store0, always);
  await (await import("./store.js")).saveLibraryMeta({ ...BEFORE, exhibits: BEFORE.exhibits.map((e) => ({ ...e, sectionsFrom: ["v1"] })) } as never, true);
  expect(page.says()).toBe("saved");
  expect((await start(store0, always)).says()).toBe("saved");
});

it("when the store cannot keep the note, the next start does not call the folder saved", async () => {
  let full = false;
  const page = await start(store0, (change) => { if (full && /linked-copy/.test(change) && !/^remove/.test(change)) throw new DOMException("no space left", "QuotaExceededError"); });
  full = true;
  await page.edit({ ...BEFORE, title: "On a full device" }).catch(() => {});
  local = stubLocalStorage(new Map(local0));
  expect((await start(store0, always)).says()).not.toBe("saved");
});

it("a library that is taken off its folder stays off it", async () => {
  const page = await start(store0, always);
  page.store.closeProject();
  await (await import("./store.js")).saveLibraryMeta({ ...BEFORE, title: "Only here" } as never);
  local = stubLocalStorage(new Map(local0)); // it still names the folder
  const next = await start(store0, always);
  expect(next.store.binding).toEqual({ kind: "unbound" });
  await next.store.autosaveToFolder();
  expect(await inFolder()).toBe(asText(BEFORE));
});

const LINK = "archie.activeBinding.v1", FILE = "archie-demo-project/.linked-copy.json";
const tokenIn = async (fs: Filesystem) => (await import("./mirror-stamp.js")).readMirrorToken(fs);

it("a token stands for one content: what comes after a save that a crash cut off gets a new one", async () => {
  let known = 0;
  await atEachMoment((p) => p.edit({ ...BEFORE, title: "A one" }), async (disk, at) => {
    const seen = await tokenIn(folder), had = await inFolder(); // another computer opens the folder now, and knows this token
    const page = await start(disk, always);
    await page.edit({ ...page.meta!, title: "A two" });
    expect([page.store.error, page.says(), await inFolder()], at).toEqual([null, "saved", asText({ ...BEFORE, title: "A two" })]);
    expect(await tokenIn(folder), at).not.toBe(seen);
    if (had.includes("A one") && seen !== await tokenIn(folder0)) known++;
  });
  expect(known).toBeGreaterThan(0);
});

it("what Studio stores of itself at a start is no edit: the folder stays as it is, also for another computer", async () => {
  const changes: string[] = [];
  const page = await start(store0, (change) => { changes.push(change); });
  const { bootLibrary } = await import("./library-boot.js");
  const { saveLibraryMeta, openExhibitStructureDir } = await import("./store.js");
  let shown = page.meta as unknown;
  const example = { id: "ex-new", slug: "new", title: "A new example", objects: [item("N")], seedVersion: "2" };
  expect(await bootLibrary({ defaults: [example as never], install: (m) => { shown = m; }, persist: async () => { await saveLibraryMeta(shown as never); return true; } })).toBeNull();
  expect(changes).toContain("fill archie-demo-project/library.json");
  const { createStructureSession } = await import("./structure-session.svelte.js");
  const { enqueueSave } = await import("./save-queue.svelte.js");
  const sections = createStructureSession({ enabled: () => true, openStructDir: openExhibitStructureDir, isTemplate: () => false, author: () => "me" as never, enqueue: enqueueSave } as never);
  await sections.ensureLoaded("a", "ex-a", [{ id: "s1", title: "One", objectId: "A1", prose: "" }] as never);
  await vi.waitFor(() => expect(changes.some((c) => c.startsWith("fill archie-demo-project/exhibits/a/structure/"))).toBe(true));
  expect(page.says()).toBe("saved");
  changes.length = 0;
  const next = await start(store0, (change) => { changes.push(change); });
  await next.store.autosaveToFolder();
  expect([next.says(), changes]).toEqual(["saved", []]);
  await next.edit({ ...BEFORE, title: "Mine" }); // and an edit is one
  expect(await inFolder()).toContain("Mine");
});

// A tool that copies the folder brings its files one by one, and the token comes last, or never.
it.each<[string, (p: Page) => Promise<void>, boolean]>([
  ["an edit", (p) => p.edit({ ...BEFORE, title: "Mine" }), false],
  ["an edit, and the tool leaves the token out", (p) => p.edit({ ...BEFORE, title: "Mine" }), true],
  ["a save over a folder that the person chose", async (p) => { p.store.closeProject(); await p.store.saveProject(); }, false],
])("the work of another computer came without its token, after a death in %s: it stays, and Archie asks", async (_what, act, noToken) => {
  await atEachMoment(act, async (disk, at) => {
    await publishLibrary(folder, { ...BEFORE, title: "Theirs" } as unknown as Library, () => [], { getAsset: async () => new Blob(["img"]) });
    if (noToken) await (await folder.root()).remove(".archie-mirror.json").catch(() => {});
    const page = await start(disk, always);
    const wasBehind = page.store.dirty;
    await page.store.autosaveToFolder(); // nobody edits
    expect(await inFolder(), at).toBe(asText({ ...BEFORE, title: "Theirs" }));
    if (page.store.binding.kind === "unbound") return;
    if (wasBehind) expect(page.store.error, at).toMatch(/changed outside Archie/);
    await page.edit({ ...page.meta!, title: "Mine too" });
    expect(await inFolder(), at).toBe(asText({ ...BEFORE, title: "Theirs" }));
    expect(page.store.error, at).toMatch(/changed outside Archie/);
  });
});

/** What an older Archie leaves: it writes the fields that it knows, and only in localStorage. */
function olderWrote(change: (record: Record<string, unknown>) => Record<string, unknown> | null) {
  const { noted: _new, nextToken: _next, ...record } = JSON.parse(local.get(LINK) ?? "{}") as Record<string, unknown>;
  const next = change(record);
  if (next) local.set(LINK, JSON.stringify(next)); else local.delete(LINK);
}
it.each<[string, (r: Record<string, unknown>) => Record<string, unknown> | null, string | null]>([
  ["edited, and did not reach the folder", ({ saved: _s, ...r }) => r, "F"],
  ["linked another folder", (r) => ({ ...r, name: "Two", handleKey: "two" }), "Two"],
  ["took the library off its folder", () => null, null],
])("an older Archie ran in between and %s: the next start believes that, and not its \u201csaved\u201d", async (_what, change, name) => {
  await start(store0, always);
  await rest();
  olderWrote(change);
  const page = await start(store0, always);
  expect([page.store.binding.name ?? null, page.store.dirty && page.store.binding.kind === "folder"]).toEqual([name, name !== null]);
  await page.edit({ ...BEFORE, title: "Later" });
  expect((await inFolder()).includes("Later")).toBe(name !== null);
  await rest();
  const last = await start(store0, always); // from now on the file counts again
  expect([last.store.binding.name ?? null, last.store.binding.saved ?? false]).toEqual([name, name !== null]);
});

it("an older Archie saved the folder in between: no question, and the folder gets the next edit", async () => {
  const { writeMirrorToken } = await import("./mirror-stamp.js");
  await writeMirrorToken(folder, "token-of-old");
  olderWrote((r) => ({ ...r, mirrorToken: "token-of-old", saved: true }));
  const page = await start(store0, always);
  expect(page.store.dirty).toBe(true); // it could have lost its own note in a crash
  await page.edit({ ...BEFORE, title: "Later" });
  expect([page.store.error, page.says(), await inFolder()]).toEqual([null, "saved", asText({ ...BEFORE, title: "Later" })]);
});

it("the first start after an Archie that did not note archie.json: it asks once, and the folder keeps what it has", async () => {
  await rest();
  olderWrote(({ folderMarker: _m, ...r }) => ({ ...r, saved: true }));
  await (await (await store0.root()).getDirectory("archie-demo-project")).remove(".linked-copy.json");
  const was = await inFolder();
  const page = await start(store0, always);
  await page.edit({ ...BEFORE, title: "Later" });
  expect([page.store.error, await inFolder()]).toEqual([expect.stringMatching(/changed outside Archie/), was]);
  await page.store.saveProject();
  await rest();
  const last = await start(store0, always);
  await last.edit({ ...BEFORE, title: "Last" });
  expect([last.store.error, await inFolder()]).toEqual([null, asText({ ...BEFORE, title: "Last" })]);
});

it("a folder that a newer Archie saved is refused, and is not taken for ours after an update", async () => {
  const { writeMirrorToken } = await import("./mirror-stamp.js");
  const newer = JSON.stringify({ format: "archie-library", version: 99 });
  const w = await (await (await folder.root()).getFile("archie.json")).writable();
  await w.write(newer); await w.close();
  await writeMirrorToken(folder, "token-of-newer");
  const page = await start(store0, always);
  await page.edit({ ...BEFORE, title: "Mine" });
  expect(page.store.error).not.toBeNull();
  await rest();
  const { mirrorToken, folderMarker } = JSON.parse(local.get(LINK)!) as Record<string, string>;
  expect([mirrorToken === "token-of-newer", folderMarker === newer]).toEqual([false, false]);
});

it("a note that the store never finishes does not hold the library, and the next start does not believe the file", async () => {
  let hangs = true;
  const page = await start(store0, (change) => (hangs && change === `fill ${FILE}` ? new Promise(() => {}) : undefined));
  const began = performance.now();
  await page.edit({ ...BEFORE, title: "One" });
  await page.edit({ ...BEFORE, title: "Two" });
  expect(performance.now() - began).toBeLessThan(5_000); // it waited once
  expect([page.says(), await inFolder()]).toEqual(["saved", asText({ ...BEFORE, title: "Two" })]);
  rest = () => Promise.resolve();
  hangs = false;
  const next = await start(store0, always);
  expect([next.meta!.title, next.says()]).toEqual(["Two", "saving"]);
  await next.store.autosaveToFolder();
  expect([next.store.error, next.says()]).toEqual([null, "saved"]);
  await rest();
  expect((await start(store0, always)).says()).toBe("saved");
});

it("a note that comes late counts again", async () => {
  let go = () => {};
  const page = await start(store0, (change) => (change === `fill ${FILE}` ? new Promise<void>((done) => { go = done; }) : undefined));
  await page.edit({ ...BEFORE, title: "One" });
  const all = setInterval(() => go(), 1);
  await vi.waitFor(() => expect(local.get("archie.linkNoted.v1")).toBe("linked"));
  await rest();
  clearInterval(all);
  expect((await start(store0, always)).says()).toBe("saved");
});

it("a library that is saved as a file stays saved after the update, until an edit", async () => {
  store0 = new MemoryFilesystem(); local = stubLocalStorage(new Map());
  await (await start(store0, always)).edit(BEFORE);
  await rest();
  local.set(LINK, JSON.stringify({ kind: "file", name: "L.archie.zip", saved: true })); // an older Archie wrote this
  for (const _start of [1, 2]) {
    const page = await start(store0, always);
    expect(page.says()).toBe("saved");
    await rest();
  }
  const page = await start(store0, always);
  const before = new Map(local);
  await page.edit({ ...BEFORE, title: "Not in the file" });
  await rest();
  local = stubLocalStorage(before); // the browser was killed
  expect((await start(store0, always)).store.dirty).toBe(true);
});
