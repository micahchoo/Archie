// The acts of Studio over the files of the desktop. Such a file holds nothing by itself (fs/lazy-file.ts), so what a browser
// reads without the methods of that file gets an empty one, and no error in a test over another store shows it.
// Real here: the store on a disk, the acts, and the drawing down to `createImageBitmap`.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveObjectURL } from "node:buffer";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem, TauriFilesystem, WORKING_IRI_BASE as BASE, ZipFilesystem, asClientId, collectFiles, loadLibrary, loadPortableExhibit, openArchieLibrary, publishLibrary, workingToLibrary, type Filesystem } from "@render/core";

const h = vi.hoisted(() => ({ root: "", out: null as null | MemoryFilesystem, chosen: null as string | null, asked: null as unknown, reads: [] as string[] }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async (options: unknown) => { h.asked = options; return h.chosen; } }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  writeFile: async (path: string, bytes: Uint8Array, { append = false } = {}) => writeFileSync(path, bytes, { flag: append ? "a" : "w" }),
  stat: async (path: string) => statSync(path),
  rename: async (from: string, to: string) => renameSync(from, to),
}));
vi.mock("./tauri-fs.js", async (original) => {
  const { diskBridge } = await import("./fake-tauri-disk.js");
  return { ...(await original<typeof import("./tauri-fs.js")>()), isTauri: () => true, defaultLibraryRoot: async () => h.root, makeTauriFilesystem: async (root: string) => new TauriFilesystem(diskBridge(h.reads), root) };
});
vi.mock("./folder-backend.js", async (original) => ({ ...(await original<typeof import("./folder-backend.js")>()), pickFolderBinding: async () => ({ fs: (h.out = new MemoryFilesystem()), name: "site" }) }));

import { WEB_JPEG_BYTES_PER_PIXEL, WEB_TIER } from "./archive-probe.js";
import * as binding from "./binding.js";
import { createExhibitSession } from "./exhibit-session.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";
import { stubPictures } from "./fake-tauri-disk.js";
import { joinLibrary } from "./join-store.js";
import { createLibraryStore } from "./library-meta.svelte.js";
import { moveContent } from "./move-content.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import type { QualityTier } from "./publish-tier.js";
import { shownToo } from "./same-picture.js";
import { enqueueSave } from "./save-queue.svelte.js";
import { openExhibitStructureDir, readAssetBlob, saveAssetFile, saveLibraryMeta, saveOriginalFile, saveThumbFile, type LibraryMeta } from "./store.js";
import { createStructureSession } from "./structure-session.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { createPictureTurns } from "./turn-picture.js";
import { createUndoWire } from "./undo-wire.js";

const top = mkdtempSync(join(tmpdir(), "archie-desktop-files-")), theirFolder = join(top, "theirs");
h.root = join(top, "library"); // one for all tests, because the store asks for the folder once
afterAll(() => rmSync(top, { recursive: true }));

const me = asClientId("me");
const item = (id: string, more: object = {}) => ({ id, label: id, source: `/assets/${id}.png`, width: 4000, height: 3000, ...more });
const META = () => ({ title: "L", exhibits: [
  { id: "ex-a", slug: "a", title: "A", objects: [item("scan"), item("stays")] },
  { id: "ex-b", slug: "b", title: "B", objects: [item("other")] },
] }) as LibraryMeta;

beforeEach(async () => {
  for (const dir of [h.root, theirFolder]) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir); }
  stubLocalStorage();
  stubPictures();
  for (const level of ["error", "warn"] as const) vi.spyOn(console, level).mockImplementation((...a) => { if (process.env.LOUD) console.log(...a); });
  for (const e of META().exhibits) for (const o of e.objects) await saveAssetFile(e.slug, `${o.id}.png`, new Blob([`4000x3000 ${o.id}`]));
});

async function studio(meta: LibraryMeta = META()) {
  await saveLibraryMeta(meta);
  const lib = createLibraryStore(meta), plates: string[] = [], told: string[] = [];
  const structure = createStructureSession({ author: () => me, openStructDir: openExhibitStructureDir, enqueue: enqueueSave, isTemplate: () => false, enabled: () => true });
  const session = createExhibitSession({ baseUrl: BASE, author: () => me, isTemplate: () => false, seedFor: () => null, markExhibitDirty: () => {}, autosaveToFolder: () => {}, touchBinding: () => {} });
  const wire = createUndoWire(() => session.session, () => session.markDirty());
  const { turn } = createPictureTurns({ baseUrl: BASE, author: () => me, lib, structure, session, wire, offerUndo: () => {}, tell: (text) => told.push(text), setPlate: (_, url) => plates.push(url), fileGone: () => {} });
  const library = { author: () => me, now: () => lib.meta, show: (m: LibraryMeta) => lib.setMeta(m), close: async () => { session.forgetCurrent(); structure.reset(); return true; } };
  await session.open("", { slug: "a", objects: lib.meta.exhibits[0]!.objects, resolveAssets: async () => {} } as never);
  return { lib, turn, plates, told, library };
}
const pictureOf = async (lib: { meta: LibraryMeta }, slug: string, label: string) => {
  const o = lib.meta.exhibits.find((e) => e.slug === slug)!.objects.find((x) => x.label === label)!;
  return (await readAssetBlob(slug, o.source.slice("/assets/".length)))!.text();
};
/** Every file under `dir` of the disk, and what is in it. */
const onDisk = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith(".png")).map((e) => readFileSync(join(e.parentPath, e.name), "utf8")).sort();

it("turns a picture, also from its first file, and shows it", async () => {
  const p = await studio();
  expect(await p.turn("scan", 1)).toBeNull();
  expect(await pictureOf(p.lib, "a", "scan")).toBe("3000x4000 scan turned 90");
  expect(await p.turn("scan", 1)).toBeNull();
  expect(await pictureOf(p.lib, "a", "scan")).toBe("4000x3000 scan turned 180");
  for (let i = 0; i < 2; i++) expect(await p.turn("scan", 1)).toBeNull();
  expect(await pictureOf(p.lib, "a", "scan")).toBe("4000x3000 scan"); // the first file itself
  for (const url of p.plates) expect((await resolveObjectURL(url)!.text())).toMatch(/^\d+x\d+ scan/);
  expect(p.plates).toHaveLength(4);
});

it("shows a small picture that was turned, which has no thumbnail", async () => {
  await saveAssetFile("a", "scan.png", new Blob(["40x30 scan"]));
  const meta = META();
  Object.assign(meta.exhibits[0]!.objects[0]!, { width: 40, height: 30 });
  const p = await studio(meta);
  expect(await p.turn("scan", 1)).toBeNull();
  expect(await resolveObjectURL(p.plates[0]!)!.text()).toBe("30x40 scan turned 90");
});

it("moves an item, and an exhibit to a new address, with the content of the files", async () => {
  const p = await studio(), before = onDisk(h.root);
  expect(before).toHaveLength(3);
  await moveContent([{ from: { slug: "a", objectId: "scan" }, to: { slug: "b" } }], p.library);
  expect(await pictureOf(p.lib, "b", "scan")).toBe("4000x3000 scan");
  await moveContent([{ from: { slug: "b" }, to: { slug: "post" } }], p.library);
  expect([await pictureOf(p.lib, "post", "scan"), await pictureOf(p.lib, "post", "other")]).toEqual(["4000x3000 scan", "4000x3000 other"]);
  expect(onDisk(h.root)).toEqual(before);
});

it("joins a library from a folder of the desktop", async () => {
  const p = await studio();
  const { diskBridge } = await import("./fake-tauri-disk.js"), fs = new TauriFilesystem(diskBridge(), theirFolder);
  const theirs = { title: "L", exhibits: [{ id: "ex-c", slug: "c", title: "C", objects: [item("third")] }] } as LibraryMeta;
  await publishLibrary(fs, workingToLibrary(theirs), () => [], { baseUrl: BASE, getAsset: async (_, name) => new Blob([`4000x3000 ${name}`]) });
  await joinLibrary({ loaded: await loadLibrary(fs), fs }, p.library, () => false);
  expect(await pictureOf(p.lib, "c", "third")).toBe("4000x3000 third.png");
});

it("finds a hidden picture that visitors still see elsewhere, by the picture or by its first file", async () => {
  const meta = META(), [a, b] = meta.exhibits as [LibraryMeta["exhibits"][0], LibraryMeta["exhibits"][0]];
  Object.assign(a.objects[0]!, { hidden: true });
  await saveAssetFile("b", "other.png", new Blob(["4000x3000 scan"]));
  const found = async () => (await shownToo(meta.exhibits)).map((s) => `${s.label} > ${s.slug}/${s.objectId}`);
  expect(await found()).toEqual(["scan > b/other"]);
  await saveAssetFile("b", "other.png", new Blob(["4000x3000 othr"])); // of the same size
  expect(await found()).toEqual([]);
  Object.assign(a.objects[0]!, { originalName: "raw.png" });
  Object.assign(b.objects[0]!, { originalName: "raw.png" });
  for (const slug of ["a", "b"]) await saveOriginalFile(slug, "raw.png", new Blob(["camera"]));
  expect(await found()).toEqual(["scan > b/other"]);
});

/** Publish, and give the media of A. */
async function publish(tier: QualityTier): Promise<Record<string, string>> {
  const meta = META();
  await saveThumbFile("a", "scan.png", new Blob(["640x480 scan"]));
  Object.assign(meta.exhibits[0]!.objects[0]!, { thumbnail: "/assets-thumb/scan.png" });
  await saveLibraryMeta(meta);
  const flows = createPublishFlows(publishDeps(() => workingToLibrary(meta)));
  flows.setTier(tier);
  await flows.localPublishFolder();
  const files = Object.entries(await collectFiles(await h.out!.root())).filter(([path]) => /^a\/assets/.test(path));
  return Object.fromEntries(files.map(([path, file]) => [path, Buffer.from((file as { bytes: Uint8Array }).bytes).toString()]));
}
const AS_STORED = { "a/assets/scan.png": "4000x3000 scan", "a/assets/stays.png": "4000x3000 stays", "a/assets-thumb/scan.png": "640x480 scan" };

it("publishes at full quality", async () => expect(await publish("archival")).toEqual(AS_STORED));

it("publishes at Web quality", async () => {
  expect(await publish("web")).toEqual({ "a/assets/scan.webp": "2400x1800 scan", "a/assets/stays.webp": "2400x1800 stays", "a/assets-thumb/scan.webp": "640x480 scan" });
});

describe("in a web view that cannot write WebP", () => {
  const jpg = (id: string, more: object = {}) => ({ ...item(id, more), source: `/assets/${id}.jpg` });
  const meta = () => ({ title: "L", exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [jpg("photo", { thumbnail: "/assets-thumb/photo.jpg" }), item("drawing"), jpg("light")] }] }) as LibraryMeta;
  beforeEach(async () => {
    stubPictures(["image/png", "image/jpeg"]);
    await saveAssetFile("a", "photo.jpg", new Blob([`4000x3000 photo${" ".repeat(9_000_000)}`]));
    await saveThumbFile("a", "photo.jpg", new Blob(["640x480 photo"]));
    await saveAssetFile("a", "drawing.png", new Blob(["4000x3000 drawing"]));
    await saveAssetFile("a", "light.jpg", new Blob(["4000x3000 l"])); // smaller than what the canvas makes of it
  });

  it("a turned WebP gets the name of the PNG that it is", async () => {
    await saveAssetFile("a", "scan.webp", new Blob(["4000x3000 scan"]));
    const one = META();
    one.exhibits[0]!.objects[0]!.source = "/assets/scan.webp";
    const p = await studio(one);
    expect(await p.turn("scan", 1)).toBeNull();
    expect(p.lib.meta.exhibits[0]!.objects[0]!.source).toMatch(/\.png$/);
    expect(await pictureOf(p.lib, "a", "scan")).toBe("3000x4000 scan turned 90");
  });

  it("Web quality makes the JPEGs smaller and leaves the rest, each with its own name, type and size", async () => {
    const flows = createPublishFlows(publishDeps(() => workingToLibrary(meta())));
    await saveLibraryMeta(meta());
    flows.setTier("web");
    await flows.localPublishFolder();
    const files = await collectFiles(await h.out!.root()), text = (path: string) => Buffer.from((files[path] as { bytes: Uint8Array }).bytes).toString();
    const media = Object.keys(files).filter((path) => /^a\/assets/.test(path));
    expect(Object.fromEntries(media.map((path) => [path, text(path).trim()]))).toEqual({
      "a/assets/photo.jpg": "2400x1800 photo", "a/assets-thumb/photo.jpg": "640x480 photo", "a/assets/drawing.png": "4000x3000 drawing", "a/assets/light.jpg": "4000x3000 l",
    });
    const { items } = JSON.parse((files["a/manifest.json"] as { text: string }).text) as { items: { width: number; items: { items: { body: { id: string; format: string; width: number } }[] }[] }[] };
    const bodies = items.map((canvas) => { const { body } = canvas.items[0]!.items[0]!; return [body.id.split("/").at(-1), body.format, canvas.width]; });
    expect(bodies).toEqual([["photo.jpg", "image/jpeg", 2400], ["drawing.png", undefined, 4000], ["light.jpg", undefined, 4000]]); // no type is said of a file that goes out as it is
  });

  it("the size that the window promises is that of the same plan", async () => {
    const sizes = async () => { const { tiers } = (await createPublishFlows(publishDeps(() => workingToLibrary(meta()))).probeLibrary())!; return tiers.web.bytesByMedia.image; };
    const pixels = 2400 * 1800, stay = "4000x3000 drawing".length + "4000x3000 l".length;
    expect(await sizes()).toBeCloseTo(pixels * WEB_JPEG_BYTES_PER_PIXEL + stay, 0);
    stubPictures();
    expect(await sizes()).toBeCloseTo(3 * pixels * WEB_TIER.bytesPerPixel, 0);
  });
});

it("cuts a large picture into tiles", async () => {
  const large = () => { const meta = META(); Object.assign(meta.exhibits[1]!.objects[0]!, { width: 6000, height: 5000 }); return meta; };
  await saveAssetFile("b", "other.png", new Blob(["6000x5000 other"]));
  const flows = createPublishFlows(publishDeps(() => workingToLibrary(large())));
  await flows.localPublishFolder();
  const tiles = Object.entries(await collectFiles(await h.out!.root())).filter(([path]) => /^b\/.*_files\//.test(path));
  expect(tiles.length).toBeGreaterThan(400);
  expect(tiles.every(([, file]) => / other$/.test(Buffer.from((file as { bytes: Uint8Array }).bytes).toString()))).toBe(true);
});

it("a preview, a file for others, a copy with the first files, and a deposit have the content of the files", async () => {
  const saved: ZipFilesystem[] = [], html: string[] = [], bags: Uint8Array[] = [];
  vi.spyOn(binding, "supportsStreamingZipSave").mockReturnValue(false);
  vi.spyOn(binding, "saveZipToDisk").mockImplementation(async (zip, name) => { saved.push(zip); return { name }; });
  vi.spyOn(binding, "saveBagZip").mockImplementation(async (bytes, name) => { bags.push(bytes); return name; });
  vi.spyOn(binding, "downloadHtml").mockImplementation((async (text: string) => { html.push(text); }) as never);
  const meta = META();
  Object.assign(meta.exhibits[0]!.objects[0]!, { provenance: { originalName: "raw.png", exifOrientation: 1, transform: { rotate: 0, flipX: false, flipY: false, swapsAxes: false } } });
  await saveOriginalFile("a", "raw.png", new Blob(["camera"]));
  const flows = createPublishFlows(publishDeps(() => workingToLibrary(meta)));
  const texts = async (fs: Filesystem) => Object.entries(await collectFiles(await fs.root())).filter(([path]) => /\/assets/.test(path)).map(([path, file]) => `${path.replace(/^.*?(?=[ab]\/assets)/, "")}: ${Buffer.from((file as { bytes: Uint8Array }).bytes)}`).sort();
  const all = ["a/assets/scan.png: 4000x3000 scan", "a/assets/stays.png: 4000x3000 stays", "b/assets/other.png: 4000x3000 other"];
  expect(await texts((await flows.previewTree()).fs)).toEqual(all);
  await flows.download({ originals: true });
  expect(await texts(saved[0]!)).toEqual(["a/assets-original/raw.png: camera", ...all]);
  await flows.downloadForVisitors();
  expect(await texts(saved[1]!)).toEqual(all);
  await flows.depositBag();
  expect(await texts(ZipFilesystem.fromZip(bags[0]!))).toEqual(all);
  expect(await flows.exportSelfContained()).toMatchObject({ ok: true });
  const inside = [...html[0]!.matchAll(/[A-Za-z0-9+/=]{400,}/g)].map(([text]) => Buffer.from(text, "base64")).find((bytes) => bytes.subarray(0, 2).toString() === "PK")!;
  expect(await texts(ZipFilesystem.fromZip(new Uint8Array(inside)))).toEqual(all);
});

describe("the file to read, as one .html", () => {
  const made = () => createPublishFlows(publishDeps(() => workingToLibrary(META()))).exportSelfContained({ name: "family.html" });
  beforeEach(() => { vi.restoreAllMocks(); h.asked = null; });

  it("asks for a place, writes the file there, and says where that is", async () => {
    h.chosen = join(theirFolder, "for Ada.html");
    expect(await made()).toEqual({ ok: true, at: { name: "for Ada.html", folder: theirFolder } });
    expect(h.asked).toMatchObject({ defaultPath: "family.html", filters: [{ extensions: ["html"] }] });
    expect(readFileSync(h.chosen, "utf8")).toContain("archie-library");
  });

  it("is not saved when the person leaves that window", async () => {
    h.chosen = null;
    expect(await made()).toEqual({ ok: false, reason: "dismissed" });
  });
});

it("a copy to work on and a file for visitors say where they really are", async () => {
  vi.restoreAllMocks();
  const flows = createPublishFlows(publishDeps(() => workingToLibrary(META())));
  for (const save of [flows.download, flows.downloadForVisitors]) {
    h.chosen = join(theirFolder, "many3.archie.zip");
    expect(await save({ name: "many.archie.zip" })).toEqual({ at: { name: "many3.archie.zip", folder: theirFolder } });
    h.chosen = null;
    expect(await save({ name: "many.archie.zip" })).toBeNull();
  }
});

it("opens an .archie.zip that lies in a folder", async () => {
  const zip = new ZipFilesystem();
  await publishLibrary(zip, workingToLibrary(META()), () => [], { baseUrl: "" });
  writeFileSync(join(theirFolder, "x.archie.zip"), zip.toZip());
  const { diskBridge } = await import("./fake-tauri-disk.js");
  const file = await (await (await new TauriFilesystem(diskBridge(), theirFolder).root()).getFile("x.archie.zip")).getFile();
  expect((await loadLibrary(await openArchieLibrary(file))).library.exhibits.map((e) => e.slug)).toEqual(["a", "b"]);
});

it("a preview plays a film from the disk and reads none of it, and a site has no trace of that address", async () => {
  const meta = META(), film = `/assets/it's (new).mp4`;
  meta.exhibits[0]!.objects.push({ id: "film", label: "Film", source: film, mediaType: "video", duration: 5 } as never);
  await saveAssetFile("a", "it's (new).mp4", new Blob(["the film"]));
  const flows = createPublishFlows(publishDeps(() => workingToLibrary(meta)));
  h.reads.length = 0;
  const { fs } = await flows.previewTree(), { exhibit, revoke } = await loadPortableExhibit(fs, "a");
  const sourceOf = (label: string) => exhibit.objects.find((o) => o.label === label)!.source;
  expect(sourceOf("Film")).toBe(`asset://localhost/${encodeURIComponent(join(h.root, "exhibits/a/assets/"))}it%27s%20%28new%29.mp4`);
  expect(await (resolveObjectURL(sourceOf("scan")) as Blob).text()).toBe("4000x3000 scan");
  expect(h.reads.filter((path) => path.endsWith(".mp4"))).toEqual([]);
  revoke();
  await flows.localPublishFolder();
  for (const tree of [fs, h.out!]) {
    const files = await collectFiles(await tree.root());
    expect(Object.entries(files).filter(([path, f]) => !path.startsWith("_viewer") && /asset:\/\/|asset\.localhost|blob:/.test("text" in f ? f.text : Buffer.from(f.bytes).toString())).map(([path]) => path)).toEqual([]);
    expect(Object.keys(files).filter((path) => path.endsWith(".mp4"))).toHaveLength(1);
  }
});
