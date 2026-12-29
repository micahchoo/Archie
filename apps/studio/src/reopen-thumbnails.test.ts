// Every way to bring a published copy back into Studio keeps its thumbnails and posters for the next publish.
// The store, the ways in, the publish flows and the writer are real, over memory. Only the browser's folder and
// file dialogs are not.
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, ZipFilesystem, collectFiles, workingToLibrary, type FileContent, type Filesystem } from "@render/core";

const h = vi.hoisted(() => ({ picked: null as unknown, zip: null as unknown, converts: false }));
vi.mock("./bake-async.js", async (original) => ({
  ...(await original<typeof import("./bake-async.js")>()),
  bakeDisplayMasterAsync: async () => { if (!h.converts) throw new Error("no canvas"); return { blob: new Blob(["webp"], { type: "image/webp" }), width: 4, height: 4 }; },
}));
vi.mock("./folder-backend.js", () => ({
  placeIn: async (chosen: unknown) => chosen,
  folderSinkSupported: () => true,
  pickFolderBinding: async () => ({ fs: h.picked, name: "site", key: "k" }),
  reopenFolderBinding: async () => ({ fs: h.picked, name: "site", key: "k" }),
  forgetFolderBinding: async () => {},
}));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: unknown, name: string) => { h.zip = fs; return { name }; },
}));

import { createBindingStore } from "./binding-store.svelte.js";
import { makeCtx } from "./fake-ingest-context.js";
import { publishDeps } from "./fake-publish-deps.js";
import { createIngestFlows } from "./ingest-flows.js";
import { bootLibrary } from "./library-boot.js";
import { forgetLibraryForTests } from "./open-library.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import type { QualityTier } from "./publish-tier.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import { loadLibraryMeta, saveAssetFile, saveLibraryMeta, saveThumbFile, type LibraryMeta } from "./store.js";
import { examplesOf } from "./stub-examples.js";

const NAMES = ["o1-photo.jpg", "o2-talk.mp4", "o3-small.png"];
const HAS_THUMB = NAMES.slice(0, 2); // an image that is small already has none
const idOf = (n: number) => `01J8ZQ4Y7N3K5M6P8R9S0T1V2${n}`;
const META: LibraryMeta = { title: "L", exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: NAMES.map((name, i) => ({
  id: idOf(i + 1), label: name, source: `/assets/${name}`, width: 4, height: 4,
  ...(HAS_THUMB.includes(name) ? { thumbnail: `/assets-thumb/${name}` } : {}),
  ...(name.endsWith(".mp4") ? { mediaType: "video" as const, duration: 1 } : {}),
})) }] };

/** What a reader's grid gets: each thumbnail file, by its place. */
const PUBLISHED = { [`a/assets-thumb/${idOf(1)}.jpg`]: "small o1-photo.jpg", [`a/assets-thumb/${idOf(2)}.mp4.jpg`]: "small o2-talk.mp4" };

/** A page over a store of its own: another computer, or this one after its data was cleared. */
const newStore = () => { disk = new MemoryFilesystem(); newPage(); };
const newPage = () => { resetSaveQueueForTests(); forgetLibraryForTests(); stubStore(disk); };
let disk: MemoryFilesystem;

beforeEach(async () => {
  h.converts = false;
  stubLocalStorage();
  vi.stubGlobal("window", { confirm: () => true, alert: (m: string) => { throw new Error(m); } });
  for (const level of ["warn", "info"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  newStore();
  await saveLibraryMeta(META);
  for (const name of NAMES) await saveAssetFile("a", name, new Blob([`full ${name}`]));
  for (const name of HAS_THUMB) await saveThumbFile("a", name, new Blob([`small ${name}`]));
});

async function flows(tier: QualityTier = "archival") {
  const meta = (await loadLibraryMeta())!;
  const made = createPublishFlows(publishDeps(() => workingToLibrary(meta), { canFolder: () => true }));
  made.setTier(tier);
  return made;
}
/** Publish what is in the store to a new folder. */
async function publish(tier?: QualityTier): Promise<MemoryFilesystem> {
  const out = new MemoryFilesystem();
  h.picked = out;
  await (await flows(tier)).localPublishFolder();
  return out;
}
async function text(fs: Filesystem, under = "a/assets-thumb/"): Promise<Record<string, string>> {
  const files: Record<string, FileContent> = await collectFiles(await fs.root());
  return Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith(under))
    .map(([path, b]) => [path, "text" in b ? b.text : Buffer.from(b.bytes).toString()]));
}
const manifestThumbs = async (fs: Filesystem) =>
  (JSON.parse((await text(fs, "a/manifest.json"))["a/manifest.json"]!) as { items: { thumbnail?: { id: string }[] }[] }).items.map((c) => c.thumbnail?.[0]?.id);

const { ctx } = makeCtx();
const ingest = createIngestFlows(ctx);
const binding = () => createBindingStore({
  flushExhibit: async () => {}, writeToFolder: async () => ({ receipt: null }), downloadProjectZip: async () => true, openFile: async () => {}, library: () => ({}) as never, zipName: () => "l", confirmReplace: async () => true, confirmHalf: async () => false, tell: () => {},
  replaceProjectFrom: ingest.replaceProjectFrom,
});
async function openFolder(site: Filesystem) { h.picked = site; await binding().openProjectFolder(); }
async function openZip() {
  const zip = (h.zip as ZipFilesystem).toZip();
  newStore();
  await ingest.openZip(new File([zip as Uint8Array<ArrayBuffer>], "l.archie.zip"));
}

const WAYS: [string, () => Promise<void>][] = [
  ["nothing is opened", async () => {}],
  ["the page starts again", async () => { newPage(); await bootLibrary({ examples: examplesOf(), install: () => {}, persist: async () => {} }); }],
  ["a published folder is opened", async () => { const site = await publish(); newStore(); await openFolder(site); }],
  ["a folder from the list of recent ones is opened", async () => {
    h.picked = await publish(); newStore();
    await binding().openRecent({ id: "k", kind: "folder", name: "site", reopenable: true, openedAt: 1 } as never, () => { throw new Error("asked"); });
  }],
  ["the linked folder is opened", async () => { const site = new MemoryFilesystem(); await (await flows()).writeToFolder(site); newStore(); await openFolder(site); }],
  ["a saved zip is opened", async () => { await (await flows()).downloadProjectZip(); await openZip(); }],
  ["a published zip is opened", async () => { await (await flows()).download(); await openZip(); }],
];
it.each(WAYS)("a publish sends the thumbnails and posters after %s", async (_way, bringBack) => {
  await bringBack();
  const site = await publish();
  expect(await text(site)).toEqual(PUBLISHED);
  expect(await manifestThumbs(site)).toEqual([...Object.keys(PUBLISHED), undefined]);
});

/** The store of an author who opened a copy before this was repaired: the files came back, their names did not. */
async function loseNames(): Promise<void> {
  await saveLibraryMeta({ ...META, exhibits: META.exhibits.map((ex) => ({ ...ex, objects: ex.objects.map(({ thumbnail: _lost, ...o }) => o) })) });
}

it.each<QualityTier>(["archival", "web"])("a %s publish finds the thumbnails of a library that lost their names", async (tier) => {
  await loseNames();
  const site = await publish(tier);
  expect(Object.values(await text(site)).sort()).toEqual(Object.values(PUBLISHED).sort());
  const refs = await manifestThumbs(site), files = Object.keys(await text(site));
  expect(refs.slice(0, 2).sort()).toEqual(files.sort());
  expect(refs[2]).toBeUndefined();
});

it("keeps the thumbnails of the linked folder when its images are written again", async () => {
  const site = new MemoryFilesystem();
  await (await flows()).writeToFolder(site);
  newStore();
  await openFolder(site);
  await (await flows()).writeToFolder(site); // full: a new page knows nothing of the folder
  expect(await manifestThumbs(site)).toEqual(["a/assets-thumb/o1-photo.jpg", "a/assets-thumb/o2-talk.mp4.jpg", undefined]);
});

it("the cover of the exhibit is a file of the new site", async () => {
  const old = await publish(); newStore(); await openFolder(old);
  const site = await publish();
  const { exhibits } = JSON.parse((await text(site, "exhibits.json"))["exhibits.json"]!) as { exhibits: { cover?: string }[] };
  expect(Object.keys(await text(site))).toContain(exhibits[0]!.cover);
});

const coverOf = async (site: Filesystem) => (JSON.parse((await text(site, "exhibits.json"))["exhibits.json"]!) as { exhibits: { cover?: string }[] }).exhibits[0]!.cover;

it.each(WAYS)("the cover that Archie made from a linked image goes when that image goes, after %s", async (_way, bringBack) => {
  const linked = { id: "o0", label: "Linked", source: "https://iiif.example/f1", width: 4, height: 4 };
  await saveLibraryMeta({ ...META, exhibits: META.exhibits.map((ex) => ({ ...ex, objects: [linked, ...ex.objects] })) });
  expect(await coverOf(await publish())).toBe("https://iiif.example/f1/full/480,/0/default.jpg");
  await bringBack();
  const meta = (await loadLibraryMeta())!;
  await saveLibraryMeta({ ...meta, exhibits: meta.exhibits.map((ex) => ({ ...ex, objects: ex.objects.slice(1) })) });
  expect(await coverOf(await publish())).toBe(`a/assets-thumb/${idOf(1)}.jpg`);
});

it.each<[QualityTier, QualityTier]>([["archival", "web"], ["web", "archival"]])("the cover is a file of the new site when the quality changes from %s to %s", async (before, after) => {
  h.converts = true; // so the first image has another file name at Web quality
  const old = await publish(before); newStore(); await openFolder(old);
  const site = await publish(after);
  expect(await coverOf(old)).toMatch(before === "web" ? /\.webp$/ : /\.jpg$/);
  expect(Object.keys(await text(site, "a/"))).toContain(await coverOf(site));
});
