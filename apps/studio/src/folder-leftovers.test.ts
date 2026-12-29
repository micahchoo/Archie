// What an act takes from its place goes from a linked folder too, also when the browser dies at any write of the store or of
// the folder. In the end the folder has the files of a folder that was saved for the first time, and no others.
// Real here: the store, the acts, what ends them at a start, the link's record, and the writer of the folder. Only the
// drawing is not. A death is as in folder-after-crash.test.ts.
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, WORKING_IRI_BASE as BASE, asClientId, copyTree, publishLibrary, workingToLibrary, type Filesystem, type FsDirectory, type Move, type PublishOptions } from "@render/core";
import type { LibraryMeta } from "./store.js";
import type { EndedMove } from "./stopped-move.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore, watchedFs } from "./stub-store.js";
import type { Act } from "./undo-line.svelte.js";
import { examplesOf } from "./stub-examples.js";

vi.setConfig({ testTimeout: 120_000, hookTimeout: 20_000 });
let granted: Filesystem;
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen, folderSinkSupported: () => true, forgetFolderBinding: async () => {}, isSameFolder: async () => false,
  pickFolderBinding: async () => ({ fs: granted, name: "F", key: "k" }), reopenFolderBinding: async () => ({ fs: granted, name: "F", key: "k" }),
}));

const me = asClientId("me");
const item = (id: string) => ({ id, label: id, source: `/assets/${id}.png`, thumbnail: `/assets-thumb/${id}.png`, width: 400, height: 300 });
const META = { title: "L", exhibits: [
  { id: "ex-a", slug: "a", title: "A", objects: [item("scan"), item("stays")] },
  { id: "ex-b", slug: "b", title: "B", objects: [item("other")] },
] } as LibraryMeta;
const RENAME: Move[] = [{ from: { slug: "a" }, to: { slug: "post" } }], TO_B: Move[] = [{ from: { slug: "a", objectId: "scan" }, to: { slug: "b" } }];

let store0: Filesystem, folder0: Filesystem, local0: [string, string][];
let disk: Filesystem, folder: Filesystem;
let rest: () => Promise<unknown> = () => Promise.resolve();

async function at(fs: Filesystem, path: string, create = false): Promise<[FsDirectory, string]> {
  const names = path.split("/"), leaf = names.pop()!;
  let dir = await fs.root();
  for (const n of names) dir = await dir.getDirectory(n, { create });
  return [dir, leaf];
}
async function put(fs: Filesystem, path: string, text: string): Promise<void> {
  const [dir, leaf] = await at(fs, path, true), w = await (await dir.getFile(leaf, { create: true })).writable();
  await w.write(text); await w.close();
}
async function paths(fs: Filesystem): Promise<string[]> {
  const out: string[] = [], walk = async (d: FsDirectory, p: string): Promise<void> => { for await (const e of d.entries()) if (e.kind === "directory") await walk(await d.getDirectory(e.name), `${p}${e.name}/`); else out.push(p + e.name); };
  await walk(await fs.root(), "");
  return out.sort();
}
const copyOf = async (fs: Filesystem): Promise<Filesystem> => { const to = new MemoryFilesystem({ keepBlobs: true }); await copyTree(fs, to); return to; };
const media = (all: string[]) => all.filter((p) => /\/assets/.test(p));

/** A start of Studio, as App.svelte does it. `alive` is asked before each change of a disk. */
async function start(alive: (change: string) => void = () => {}) {
  await rest();
  vi.resetModules();
  stubStore(watchedFs(disk, alive));
  granted = watchedFs(folder, alive);
  const queue = await import("./save-queue.svelte.js"), store = await import("./store.js"), turnsHere = await import("./turns-on-demand.js"), parts = await import("./move-content.js");
  const { createLibraryStore } = await import("./library-meta.svelte.js"), { createExhibitSession } = await import("./exhibit-session.svelte.js");
  const { createStructureSession } = await import("./structure-session.svelte.js"), { createUndoWire } = await import("./undo-wire.js"), { bootLibrary } = await import("./library-boot.js");
  const { createBindingStore } = await import("./binding-store.svelte.js"), { tellFolder } = await import("./moves.svelte.js");
  const { AnnotationSession } = await import("@render/core");
  rest = (await import("./link-record.js")).storedLink;
  const file = async (slug: string, sub: string, name: string) => { try { const [dir, leaf] = await at(disk, `archie-demo-project/exhibits/${slug}/${sub}/${name}`); return await (await dir.getFile(leaf)).getFile(); } catch { return null; } };
  const publish = async (fs: Filesystem, plan: Partial<PublishOptions> = {}) => {
    const logs = new Map(await Promise.all(lib.meta.exhibits.map(async (e) => [e.id as string, (await AnnotationSession.load((await store.openExhibitAnnotationsDir(e.slug))!, () => me)).entries] as const)));
    return publishLibrary(fs, workingToLibrary(lib.meta), (id) => logs.get(id) ?? [], {
      getAsset: (slug, name) => file(slug, "assets", name), getThumbnail: (slug, name) => file(slug, "assets-thumb", name), getOriginal: (slug, name) => file(slug, "assets-original", name), ...plan,
    });
  };
  const said = new Map<string, () => boolean>();
  const lib = createLibraryStore({ exhibits: [] } as LibraryMeta, {
    onAfterPersist: () => { bnd.touch(); void bnd.autosaveToFolder(); },
    onDirty: (d) => { if (d.kind === "library") bnd.markLibraryDirty(); else if (d.kind === "exhibit-assets") bnd.markAssetsDirty(d.slug); else if (d.kind === "exhibit-removed") bnd.markExhibitRemoved(d.slug); else bnd.markExhibitDirty(d.slug); },
  });
  const bnd = createBindingStore({
    flushExhibit: async () => {}, writeToFolder: async (fs, plan) => ({ ...await publish(fs, plan), receipt: null }),
    downloadProjectZip: async () => true, replaceProjectFrom: async () => ({ missing: [] }), openFile: async () => {}, library: () => ({}) as never, zipName: () => "l", confirmReplace: async () => true, confirmHalf: async () => false,
    tell: (text, _ok, _stays, stands = () => true) => { said.set(text, stands); },
  });
  const structure = createStructureSession({ author: () => me, openStructDir: store.openExhibitStructureDir, enqueue: queue.enqueueSave, isTemplate: () => false, enabled: () => true });
  const session = createExhibitSession({ baseUrl: BASE, author: () => me, isTemplate: () => false, seedFor: () => null, markExhibitDirty: (s) => bnd.markExhibitDirty(s), autosaveToFolder: () => void bnd.autosaveToFolder(), touchBinding: () => bnd.touch() });
  const wire = createUndoWire(() => session.session, () => session.markDirty()), acts: Act[] = [], stopped: EndedMove[] = [];
  const draw = async (f: Blob, how: { rotate?: number }) => ({ blob: new Blob([`${await f.text()} turned ${how.rotate}`]), width: how.rotate! % 180 ? 300 : 400, height: how.rotate! % 180 ? 400 : 300, thumb: new Blob(["small"]) });
  const turns = turnsHere.turnsOnDemand({ baseUrl: BASE, author: () => me, lib, structure, session, wire, offerUndo: (act) => acts.push(act), tell: () => {}, setPlate: () => {}, fileGone: bnd.markRemoved, draw: draw as never });
  const library = {
    author: () => me, now: () => lib.meta, show: (meta: LibraryMeta) => lib.setMeta(meta),
    close: async () => { await turns.idle(); if (session.openSlug) await session.save(session.openSlug); session.forgetCurrent(); structure.reset(); turns.forget(); return true; },
  };
  const page = {
    lib, bnd, acts,
    says: () => [...said].filter(([, stands]) => stands()).map(([text]) => text),
    open: async (slug: string) => { await session.open("", { slug, objects: lib.meta.exhibits.find((x) => x.slug === slug)!.objects, resolveAssets: async () => {} }); },
    turn: turns.turn,
    /** As `run` in moves.svelte.ts. */
    move: async (moves: Move[]) => { const moved = await parts.moveContent(moves, library); tellFolder(bnd, moved); await page.saved(); return moved; },
    back: async (moved: Parameters<typeof parts.moveBack>[0]) => { tellFolder(bnd, await parts.moveBack(moved, library)); await page.saved(); },
    /** A colleague's copy brings an item to A, and an exhibit. */
    join: async () => {
      const fs = new MemoryFilesystem({ keepBlobs: true }), more = { ...item("new"), originalName: "raw.png" };
      const theirs = { ...META, exhibits: [{ ...META.exhibits[0]!, objects: [...META.exhibits[0]!.objects, more] }, META.exhibits[1]!, { id: "ex-c", slug: "c", title: "C", objects: [item("third")] }] } as LibraryMeta;
      const bytes = async (_: string, name: string) => new Blob([name]);
      await publishLibrary(fs, workingToLibrary(theirs), () => [], { baseUrl: BASE, getAsset: bytes, getThumbnail: bytes, getOriginal: bytes });
      const { loadLibrary } = await import("@render/core"), { joinLibrary } = await import("./join-store.js");
      const done = await joinLibrary({ loaded: await loadLibrary(fs), fs }, library, () => false);
      tellFolder(bnd, done); await page.saved();
      return done;
    },
    unjoin: async (done: Awaited<ReturnType<typeof import("./join-store.js").joinLibrary>>) => { tellFolder(bnd, await (await import("./join-store.js")).undoJoin(done, library)); await page.saved(); },
    /** The folder has all, or the page is dead. */
    saved: async () => { for (let i = 0; i < 20 && bnd.dirty && bnd.error === null; i++) { await bnd.autosaveToFolder(); await new Promise((r) => setTimeout(r, 0)); } },
    /** What the folder has and a first save has not, and the other way round. */
    async differs(): Promise<string[]> {
      const first = new MemoryFilesystem();
      await publish(first);
      const want = new Set(await paths(first)), have = new Set((await paths(folder)).filter((p) => !p.startsWith(".")));
      return [...[...have].filter((p) => !want.has(p)).map((p) => `left ${p}`), ...[...want].filter((p) => !have.has(p)).map((p) => `lacks ${p}`)];
    },
  };
  const meta = await store.loadLibraryMeta().catch(() => null);
  if (!meta) return page;
  const refused = await bootLibrary({ examples: examplesOf(), install: (m) => lib.setMeta(m), persist: () => lib.persist(), moved: (end) => { stopped.push(end); } });
  expect(refused).toBeNull();
  await bnd.boot();
  for (const end of stopped) tellFolder(bnd, end);
  const { changed, stuck } = await turns.finish();
  expect(stuck).toBe(false);
  for (const slug of changed) bnd.markExhibitDirty(slug);
  return page;
}
type Page = Awaited<ReturnType<typeof start>>;

beforeEach(async () => {
  for (const level of ["error", "warn"] as const) vi.spyOn(console, level).mockImplementation((...a) => { if (process.env.LOUD) console.log(...a); });
  const local = stubLocalStorage(new Map());
  disk = new MemoryFilesystem({ keepBlobs: true }); folder = new MemoryFilesystem({ keepBlobs: true });
  await put(disk, "archie-demo-project/library.json", JSON.stringify(META));
  await put(disk, "archie-demo-project/id-scheme.json", JSON.stringify({ idScheme: 2 }));
  for (const e of META.exhibits) for (const o of e.objects) for (const sub of ["assets", "assets-thumb"]) await put(disk, `archie-demo-project/exhibits/${e.slug}/${sub}/${o.id}.png`, `${sub} ${o.id}`);
  const page = await start();
  await page.bnd.saveProject();
  expect([page.bnd.dirty, await page.differs()]).toEqual([false, []]);
  await rest();
  store0 = disk; folder0 = folder; local0 = [...local];
});

/** `act`, on a browser that dies before its Nth change of a disk, for each N until it lives. `prepare` is before that. */
async function atEachMoment(prepare: (page: Page) => Promise<void>, act: (page: Page) => Promise<unknown>, meanwhile: () => Promise<void> = async () => {}, after: (page: Page) => Promise<void> = async () => {}): Promise<number> {
  for (let n = 0; ; n++) {
    const local = stubLocalStorage(new Map(local0));
    disk = await copyOf(store0); folder = await copyOf(folder0);
    let changes = -1, last = "";
    const page = await start((change) => { if (changes < 0) return; if (changes++ >= n) throw new Error(`dead before ${change}`); last = change; });
    await prepare(page);
    await page.saved();
    await rest();
    const before = new Map(local);
    changes = 0;
    await act(page).catch((e: unknown) => { if (changes <= n) throw e; });
    await page.saved().catch(() => {});
    await rest();
    const lived = changes <= n;
    stubLocalStorage(before); // Chromium writes it late
    await meanwhile();
    const next = await start();
    await next.saved();
    await after(next);
    expect([await next.differs(), next.bnd.dirty], `after ${n} changes, the last one ${last}`).toEqual([[], false]);
    if (lived) return n;
  }
}
const none = async () => {};
const turn = async (p: Page) => { await p.open("a"); expect(await p.turn("scan", 1)).toBeNull(); };
let moved: Awaited<ReturnType<Page["move"]>>, joined: Awaited<ReturnType<Page["join"]>>;

it.each<[string, (p: Page) => Promise<void>, (p: Page) => Promise<unknown>]>([
  ["a turn", (p) => p.open("a"), (p) => p.turn("scan", 1)],
  ["Undo of a turn", turn, async (p) => p.acts[0]!.undo()],
  ["a second turn", turn, (p) => p.turn("scan", 1)],
  ["a new address", none, (p) => p.move(RENAME)],
  ["Undo of a new address", async (p) => { moved = await p.move(RENAME); }, (p) => p.back(moved)],
  ["a move of an item", none, (p) => p.move(TO_B)],
  ["a move of an item that was turned", turn, (p) => p.move(TO_B)],
  ["a join", none, (p) => p.join()],
  ["Undo of a join", async (p) => { joined = await p.join(); }, (p) => p.unjoin(joined)],
  ["Undo of a move", async (p) => { moved = await p.move(TO_B); }, (p) => p.back(moved)],
])("%s: whenever the browser dies, nothing of the old place stays in the folder", async (_, prepare, act) => {
  expect(await atEachMoment(prepare, act)).toBeGreaterThan(15);
});

it("a person's file is in the way of a move, and the browser dies: when there is room, the old copies go, and nothing is said any more", async () => {
  const theirs = "b/assets/scan.png";
  await put(folder0, theirs, "a photo of the person's, with another size");
  let waited = 0;
  await atEachMoment(none, (p) => p.move(TO_B).then(() => {}), none, async (next) => {
    const [dir, leaf] = await at(folder, theirs), isInTheWay = next.bnd.error !== null;
    if (isInTheWay) expect(media(await paths(folder))).toContain("a/assets/scan.png"); // it is still the only copy there
    await dir.remove(leaf);
    if (!isInTheWay) return;
    waited++;
    await next.bnd.saveProject();
    expect([next.bnd.error, next.says()]).toEqual([null, []]);
  });
  expect(waited).toBeGreaterThan(5);
});

it("the sentence about a file that stays goes when the file has gone, and not before", async () => {
  await put(folder, "a/diary.txt", "mine");
  const p = await start();
  await p.move(RENAME);
  const stays = [expect.stringMatching(/^This file stays .*a\/diary\.txt/)];
  expect(p.says()).toEqual(stays);
  p.lib.patchLibrary({ title: "M" });
  await p.lib.persist();
  await p.saved();
  expect(p.says()).toEqual(stays);
  await (await folder.root()).remove("a");
  await p.bnd.saveProject();
  expect(p.says()).toEqual([]);
});
