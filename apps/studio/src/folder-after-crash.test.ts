// A browser that dies at any moment of an edit, with a library that is linked to a folder. What the next start says of
// the folder must be true, the folder must still open, and it must get the edit without a question.
// Real here: the store, the link's record, the save queue, the writer of the folder. A death is every change to a disk
// after the Nth that does not happen, and localStorage as it was before the edit: Chromium writes that late.
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, copyTree, loadLibrary, publishLibrary, type Filesystem, type Library } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";
import { examplesOf } from "./stub-examples.js";

vi.setConfig({ testTimeout: 60_000, hookTimeout: 20_000 });
let local = new Map<string, string>();
let folder: Filesystem, granted: Filesystem;
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen, folderSinkSupported: () => true, forgetFolderBinding: async () => {}, isSameFolder: async (a?: string, b?: string) => !!a && a === b,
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
    downloadProjectZip: async () => true, replaceProjectFrom: async (loaded) => { store.closeProject(); page.meta = loaded.library as unknown as Lib; return { missing: [] }; },
    confirmHalf: async (name) => { half.push(name); return opensHalf(); },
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
/** The question before a folder that may not be complete is opened: when it came, and what the person says. */
const half: string[] = [];
let opensHalf: () => boolean | Promise<boolean> = () => false;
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
  told.length = half.length = 0; opensHalf = () => false;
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
      expect(told, at).toEqual([expect.stringMatching(/has not ended.*computer that saved it/)]);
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
  expect(await bootLibrary({ examples: examplesOf(example as never), install: (m) => { shown = m; }, persist: async () => { await saveLibraryMeta(shown as never); return true; } })).toBeNull();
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

// ——— Another computer opens the folder of a save that did not end ———

const NEXT: Lib = lib("L", exhibit("a", "Alpha", "A1", "B1"), exhibit("b", "Beta, and more", "B2")); // B1 went to another exhibit
const bytesIn = async (fs: Filesystem) => JSON.stringify(await Promise.all((await files(fs)).map(async (path) => {
  let dir = await fs.root(); const names = path.split("/"), last = names.pop()!;
  for (const name of names) dir = await dir.getDirectory(name);
  return [path, await (await (await dir.getFile(last)).getFile()).text()];
})));
/** Studio on a computer that has not seen this folder. */
const elsewhere = async () => { await rest(); local = stubLocalStorage(new Map()); return start(new MemoryFilesystem(), always); };

it("a folder that is half written: another computer hears it before anything is replaced, and a whole one is not asked about", async () => {
  let asked = 0, opened = 0;
  await atEachMoment((p) => p.edit(NEXT), async (_disk, at) => {
    const was = await bytesIn(folder), isWhole = [asText(BEFORE), asText(NEXT)].includes(await inFolder()) && !(await files(folder)).includes("archie-files-new.json");
    half.length = 0;
    const other = await elsewhere();
    other.meta = { ...BEFORE, title: "The other's own" };
    await other.store.openProjectFolder();
    if (half.length > 0) {
      asked++;
      expect([other.meta.title, other.store.binding.kind, await bytesIn(folder)], at).toEqual(["The other's own", "unbound", was]);
    } else {
      opened++;
      expect([other.store.binding.kind, other.store.binding.saved], at).toEqual(["folder", true]);
      expect([asText(BEFORE), asText(NEXT)], at).toContain(asText(other.meta));
    }
    if (isWhole) expect(half, at).toEqual([]);
  });
  expect(asked).toBeGreaterThan(5);
  expect(opened).toBeGreaterThan(2);
});

it("the person opens it as it is: their edits stay out of the folder, the first computer completes it, and then it opens as usual", async () => {
  let asked = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk, at) => {
    const ofFirst = [...local0], was = await bytesIn(folder);
    half.length = told.length = 0; opensHalf = () => true;
    const other = await elsewhere();
    await other.store.openProjectFolder();
    if (half.length === 0) return;
    asked++;
    expect([half.length, other.store.binding.kind, told], at).toEqual([1, "unbound", [expect.stringMatching(/not linked/)]]);
    await other.edit({ ...other.meta!, title: "Mine now" });
    expect(await bytesIn(folder), at).toBe(was);

    await rest();
    local = stubLocalStorage(new Map(ofFirst));
    const first = await start(disk, always);
    await first.store.autosaveToFolder();
    expect([first.store.error, first.says(), await inFolder()], at).toEqual([null, "saved", asText(first.meta!)]);
    half.length = 0;
    const again = await elsewhere();
    await again.store.openProjectFolder();
    expect([half, again.store.binding.kind, asText(again.meta!)], at).toEqual([[], "folder", asText(first.meta!)]);
  });
  expect(asked).toBeGreaterThan(5);
});

it("the person saves what they opened into that folder: the first computer is asked, and still has its work", async () => {
  let asked = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk, at) => {
    const ofFirst = [...local0];
    half.length = 0; opensHalf = () => true;
    const other = await elsewhere();
    await other.store.openProjectFolder();
    if (half.length === 0) return;
    asked++;
    await other.edit({ ...other.meta!, title: "Mine now" });
    await other.store.saveProject(); // the person picks this folder
    const theirs = await inFolder();
    expect([other.store.binding.kind, theirs.includes("Mine now")], at).toEqual(["folder", true]);

    await rest();
    local = stubLocalStorage(new Map(ofFirst));
    const first = await start(disk, always), had = asText(first.meta!);
    await first.store.autosaveToFolder();
    await first.edit({ ...first.meta! });
    expect([first.store.error, asText(first.meta!), await inFolder()], at).toEqual([expect.stringMatching(/changed outside Archie/), had, theirs]);
  });
  expect(asked).toBeGreaterThan(5);
});

it("the first computer completes the folder while the question is open: what is opened is the complete one, and it is linked", async () => {
  folder = await copyOf(folder0);
  const page = await start(await copyOf(store0), (change) => { if (change.includes("exhibits.json") && !change.includes("files")) throw new Error("dead"); });
  await page.edit(NEXT).catch(() => {});
  const other = await elsewhere();
  opensHalf = async () => { await publishLibrary(folder, NEXT as unknown as Library, () => [], { getAsset: async () => new Blob(["img"]) }); return true; };
  await other.store.openProjectFolder();
  expect([half.length, other.store.binding.kind, asText(other.meta!)]).toEqual([1, "folder", asText(NEXT)]);
});

it("a tool that syncs has brought only a part: the question comes until all that the library needs is there", async () => {
  // The list of files has their sizes, so a file that changed and kept its size is not seen.
  const NEW: Lib = lib("L", exhibit("a", "Alpha", "A1", "B1", "A30"), exhibit("b", "Beta, and more", "B2")), full = await copyOf(folder0);
  await publishLibrary(full, NEW as unknown as Library, () => [], { getAsset: async () => new Blob(["img"]) });
  const names = await files(full);
  for (const order of [names, [...names].reverse()]) {
    const synced = await copyOf(folder0);
    let mixes = 0;
    for (const path of order) {
      const part = path.split("/"), last = part.pop()!;
      let from = await full.root(), to = await synced.root();
      for (const name of part) { from = await from.getDirectory(name); to = await to.getDirectory(name, { create: true }); }
      const w = await (await to.getFile(last, { create: true })).writable();
      await w.write(await (await from.getFile(last)).readable()); await w.close();
      folder = synced; half.length = 0;
      const other = await elsewhere();
      await other.store.openProjectFolder();
      if (other.store.binding.kind !== "folder") { mixes++; continue; }
      expect([asText(BEFORE), asText(NEW)], path).toContain(asText(other.meta!));
    }
    expect(mixes).toBeGreaterThan(0);
    expect(half).toEqual([]); // all of it is there now
  }
});

it("git gave the files other line ends: no question", async () => {
  for (const path of (await files(folder)).filter((name) => name.endsWith(".json"))) {
    const names = path.split("/"), last = names.pop()!;
    let dir = await folder.root();
    for (const name of names) dir = await dir.getDirectory(name);
    const file = await dir.getFile(last), text = await (await file.getFile()).text(), w = await file.writable();
    await w.write(text.replaceAll("\n", "\r\n")); await w.close();
  }
  const other = await elsewhere();
  await other.store.openProjectFolder();
  expect([half, other.store.binding.kind]).toEqual([[], "folder"]);
});

it("the browser that was killed opens its own folder before its save is complete: no question, and its work is there", async () => {
  let began = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk, at) => {
    const page = await start(disk, always), had = asText(page.meta!); // access came only with this open, so no autosave ran
    if (!(await files(folder)).includes("archie-files-new.json")) return; // it is whole, as it was before or after
    began++;
    await page.store.openProjectFolder();
    expect([half, asText(page.meta!), page.says(), await inFolder()], at).toEqual([[], had, "saved", had]);
  });
  expect(began).toBeGreaterThan(5);
});

// ——— Whose save is it that did not end? The second list says that ———

/** The text of the folder's second list, or "" when there is none. It is made empty, before the first file of a save. */
const LIST = "archie-files.json", NEW_LIST = "archie-files-new.json", TOKEN = ".archie-mirror.json", MARKER = "archie.json";
const textOf = async (path: string) => { try { return await (await (await (await folder.root()).getFile(path)).getFile()).text(); } catch { return ""; } };
const secondList = () => textOf(NEW_LIST);
const putText = async (path: string, text: string) => {
  const names = path.split("/"), last = names.pop()!;
  let dir = await folder.root();
  for (const name of names) dir = await dir.getDirectory(name);
  const w = await (await dir.getFile(last, { create: true })).writable(); await w.write(text); await w.close();
};
const THEIRS: Lib = { ...BEFORE, title: "Theirs, with another name" };
type Computer = { store: Filesystem; local: [string, string][] };
/** A computer with an edit that the folder has not: the browser gave no access. */
async function behind(): Promise<Computer> {
  const store = await copyOf(store0);
  local = stubLocalStorage(new Map(local0));
  const page = await start(store, always);
  granted = watchedFs(folder, () => { throw new Error("no access"); });
  await page.edit({ ...BEFORE, title: "Mine" }).catch(() => {});
  await rest();
  return { store, local: [...local] };
}
/** Another computer that is linked to this folder. */
async function linked(): Promise<Computer> {
  const store = new MemoryFilesystem();
  await rest();
  local = stubLocalStorage(new Map());
  const page = await start(store, always);
  await page.store.openProjectFolder();
  await rest();
  return { store, local: [...local] };
}
/** It opens the folder by hand, or starts with access. By hand, a folder that is complete by now opens. */
async function come(it: Computer, how: "by hand" | "at a start") {
  await rest();
  local = stubLocalStorage(new Map(it.local));
  half.length = 0;
  const page = await start(await copyOf(it.store), always);
  await (how === "by hand" ? page.store.openProjectFolder() : page.store.autosaveToFolder());
  const isOpened = how === "by hand" && page.store.binding.saved === true && half.length === 0 && asText(page.meta!) === await inFolder();
  return { asked: half.length > 0 || /changed outside Archie/.test(page.store.error ?? ""), isOpened, title: page.meta!.title, says: page.says() };
}
const WAYS = ["by hand", "at a start"] as const;
/** Each thing that another computer's save leaves when it stops after N changes of a disk, over `from`. */
async function atEachMomentOf(other: Computer, from: Filesystem, check: (at: string) => Promise<void>): Promise<number> {
  const was = [store0, folder0, local0] as const;
  [store0, folder0, local0] = [other.store, from, other.local];
  let moments = 0;
  try {
    await atEachMoment(async (p) => { p.store.markLibraryDirty(); p.meta = THEIRS; await p.store.saveProject(); if (p.store.stopped) await p.store.saveProject(); }, async (_disk, at) => {
      if (await secondList() === "") return;
      moments++;
      await check(at);
    });
  } finally { [store0, folder0, local0] = was; }
  return moments;
}

it("another computer's save runs, or stopped: this one asks and writes nothing", async () => {
  const mine = await behind(), other = await linked();
  let opened = 0;
  const moments = await atEachMomentOf(other, folder0, async (at) => {
    const was = folder, there = await bytesIn(folder);
    for (const how of WAYS) {
      folder = await copyOf(was);
      const it = await come(mine, how);
      if (it.isOpened) { opened++; expect(await bytesIn(folder), at).toBe(there); continue; }
      expect([it, await bytesIn(folder)], `${how}, ${at}`).toEqual([{ asked: true, isOpened: false, title: "Mine", says: expect.anything() }, there]);
    }
  });
  expect(moments).toBeGreaterThan(5);
  expect(opened).toBe(1); // after its `archie.json` all of it is there
});

it("this browser's save was stopped, and then another computer saves: the list is the other one's, so this one asks", async () => {
  const other = await linked();
  let mixed = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk) => {
    if (await secondList() === "" || mixed++ % 6 !== 0) return; // every sixth one: each has all moments of the other save
    const mine: Computer = { store: disk, local: [...local0] }, stopped = folder, signed = await secondList();
    const moments = await atEachMomentOf(other, stopped, async (at) => {
      if (await secondList() === signed) return; // the other one has not begun
      const was = folder, there = await bytesIn(folder);
      for (const how of WAYS) {
        folder = await copyOf(was);
        const it = await come(mine, how);
        expect([it.asked || it.isOpened, await bytesIn(folder)], `${how}, ${at}`).toEqual([true, there]);
      }
    });
    expect(moments).toBeGreaterThan(3);
  });
  expect(mixed).toBeGreaterThan(6);
});

it("a second list without a name, from an older Archie: this one asks", async () => {
  await atEachMoment((p) => p.edit(NEXT), async (disk, at) => {
    const text = await secondList();
    if (text === "") return;
    const { by: _by, ...list } = JSON.parse(text) as Record<string, unknown>;
    await putText(NEW_LIST, JSON.stringify(list, null, 1));
    const was = folder, there = await bytesIn(folder);
    for (const how of WAYS) {
      folder = await copyOf(was);
      const it = await come({ store: disk, local: [...local0] }, how);
      expect([it.asked || it.isOpened, await bytesIn(folder)], `${how}, ${at}`).toEqual([true, there]);
    }
  });
});

it.each([["and its list of files", [TOKEN, MARKER, NEW_LIST]], ["and not its list of files", [TOKEN, MARKER, NEW_LIST, LIST]]] as const)("this browser's save was stopped, and a tool brings another computer's files %s, before its token: this one asks", async (_what, old) => {
  let came = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk, at) => {
    if (await secondList() === "") return;
    came++;
    const kept = await Promise.all(old.map(async (path) => [path, await textOf(path)] as const));
    await publishLibrary(folder, THEIRS as unknown as Library, () => [], { getAsset: async () => new Blob(["img"]) });
    for (const [path, text] of kept) await putText(path, text);
    const was = folder, there = await bytesIn(folder);
    for (const how of WAYS) {
      folder = await copyOf(was);
      const it = await come({ store: disk, local: [...local0] }, how);
      expect([it.asked || it.isOpened, await bytesIn(folder)], `${how}, ${at}`).toEqual([true, there]);
    }
  });
  expect(came).toBeGreaterThan(10);
});

it("a drive that keeps half of a file: the browser whose save it was completes it, and does not ask", async () => {
  let cut = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk, at) => {
    const last = /fill (.+\.json)$/.exec(at)?.[1];
    if (await secondList() === "" || last === undefined || last === NEW_LIST || last === MARKER || (await textOf(last)) === "") return;
    cut++;
    await putText(last, (await textOf(last)).slice(0, -20));
    const was = folder;
    for (const how of WAYS) {
      folder = await copyOf(was);
      expect([await come({ store: disk, local: [...local0] }, how), await inFolder()], `${how}, ${at}`).toEqual([{ asked: false, isOpened: how === "by hand", title: NEXT.title, says: "saved" }, asText(NEXT)]);
    }
  });
  expect(cut).toBeGreaterThan(3);
});

it("the name is in the second list only, and the store has it before that list is there", async () => {
  let named = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk, at) => {
    const list = await secondList();
    if (list !== "") {
      named++;
      const { nextToken } = JSON.parse(await (await (await (await (await disk.root()).getDirectory("archie-demo-project")).getFile(".linked-copy.json")).getFile()).text()) as { nextToken: string };
      expect(JSON.parse(list).by, at).toBe(nextToken);
      expect((await textOf(LIST)) + (await textOf(MARKER)), at).not.toContain(nextToken);
    }
  });
  expect(named).toBeGreaterThan(10);
});

it("this browser's save is stopped, and so is the one that completes it: the next one completes it, and does not ask", async () => {
  let moments = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk) => {
    if (await secondList() === "" || moments++ % 4 !== 0) return;
    const was = [store0, folder0] as const;
    [store0, folder0] = [disk, folder];
    try {
      await atEachMoment((p) => p.store.autosaveToFolder(), async (again, at) => {
        if (!(await files(folder)).includes(NEW_LIST)) return;
        const there = folder;
        for (const how of WAYS) {
          folder = await copyOf(there);
          expect([(await come({ store: again, local: [...local] }, how)).asked, await inFolder()], `${how}, ${at}`).toEqual([false, asText(NEXT)]);
        }
      });
    } finally { [store0, folder0] = was; }
  });
  expect(moments).toBeGreaterThan(10);
});

it("the second list was cut short: it still says whose save it is", async () => {
  let cut = 0;
  await atEachMoment((p) => p.edit(NEXT), async (disk, at) => {
    const list = await secondList();
    if (list === "") return;
    cut++;
    const was = folder, mine: Computer = { store: disk, local: [...local0] };
    for (const how of WAYS) for (const [text, asked] of [[list.slice(0, -20), false], [list.replace(/"by": "[^"]*"/, '"by": "somebody"').slice(0, -20), true]] as const) {
      folder = await copyOf(was);
      await putText(NEW_LIST, text);
      const it = await come(mine, how);
      expect(it.asked || it.isOpened && asked, `${how}, ${at}`).toBe(asked);
    }
  });
  expect(cut).toBeGreaterThan(10);
});

it("a tool brings another computer's files and list before its `archie.json`, and no save stopped here: this one asks", async () => {
  const mine = await behind(), kept = await Promise.all([TOKEN, MARKER].map(async (path) => [path, await textOf(path)] as const));
  await publishLibrary(folder, THEIRS as unknown as Library, () => [], { getAsset: async () => new Blob(["img"]) });
  for (const [path, text] of kept) await putText(path, text);
  const was = folder, there = await bytesIn(folder);
  for (const how of WAYS) {
    folder = await copyOf(was);
    expect([(await come(mine, how)).asked, await bytesIn(folder)], how).toEqual([true, there]);
  }
});

it("another computer's save begins just now, and its second list is still empty: this one waits for the name, and asks", async () => {
  const mine = await behind(), was = folder;
  for (const how of WAYS) {
    folder = await copyOf(was);
    await putText(NEW_LIST, "");
    const { files: _files, ...list } = JSON.parse(await textOf(LIST)) as Record<string, unknown>;
    const at = folder, soon = new Promise<void>((done) => setTimeout(() => void (async () => { folder = at; await putText(NEW_LIST, JSON.stringify({ ...list, by: "somebody", files: {} }, null, 1)); done(); })(), 150));
    const it = await come(mine, how);
    await soon;
    expect([it.asked, await inFolder()], how).toEqual([true, asText(BEFORE)]);
  }
});
