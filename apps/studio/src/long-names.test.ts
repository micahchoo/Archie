// An item from before 28 December 2026 can have a stored name of more than 255 bytes. The browser's store takes it, and no
// disk does. The copies here go to a real disk; the store, the flows, the writer and the opening are real too.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem, asClientId, copyTree, loadLibrary, orientationTransform, workingToLibrary, type Filesystem } from "@render/core";
import { NodeFilesystem } from "@render/core/node";

const h = vi.hoisted(() => ({ zip: null as null | Filesystem }));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: Filesystem, name: string) => { h.zip = fs; return { name }; },
}));

import { publishDeps } from "./fake-publish-deps.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { createIngestFlows } from "./ingest-flows.js";
import { forgetLibraryForTests } from "./open-library.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import { loadLibraryMeta, readAssetBlob, readOriginalBlob, saveAssetFile, saveLibraryMeta, saveOriginalFile, saveThumbFile, type LibraryMeta } from "./store.js";

const ONE = "01KX0000000000000000000001", TWO = "01KX0000000000000000000002", long = `${ONE}-${"a".repeat(246)}`, film = `${TWO}-${"b".repeat(240)}.mp4`;
const META: LibraryMeta = {
  title: "L",
  exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [
    { id: ONE, source: `/assets/${long}1.png`, thumbnail: `/assets-thumb/${long}1.png`, label: "one", width: 4, height: 4, provenance: { exifOrientation: 6, transform: orientationTransform(6), originalName: `${long}1.jpg` } },
    { id: TWO, source: `/assets/${film}`, thumbnail: `/assets-thumb/${film}`, label: "two", mediaType: "video", width: 4, height: 4 },
    { id: "3", source: "/assets/3-short.png", label: "three", width: 4, height: 4 },
    { id: "4", source: `/assets/${long}2.png`, label: "four", width: 4, height: 4 }, // the name differs at its end only
  ] }],
};
const dirs: string[] = [];
const newDisk = () => { const dir = mkdtempSync(join(tmpdir(), "archie-long-")); dirs.push(dir); return dir; };
const files = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).filter((p) => /\/assets.*\//.test(p)).sort();
const newBrowser = () => { resetSaveQueueForTests(); forgetLibraryForTests(); stubStore(new MemoryFilesystem()); };
const flows = (meta = META) => createPublishFlows(publishDeps(() => workingToLibrary(meta), { publishBase: () => "https://x.example/" }));

beforeEach(async () => {
  h.zip = null;
  stubLocalStorage();
  newBrowser();
  vi.stubGlobal("createImageBitmap", async () => ({ width: 4, height: 4, close() {} }));
  for (const level of ["warn", "info", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await saveLibraryMeta(META);
  for (const n of [`${long}1.png`, `${long}2.png`, film, "3-short.png"]) await saveAssetFile("a", n, new Blob([`master ${n.slice(-6)}`]));
  for (const n of [`${long}1.png`, film]) await saveThumbFile("a", n, new Blob([`small ${n.slice(-6)}`]));
  await saveOriginalFile("a", `${long}1.jpg`, new Blob(["as the camera made it"]));
});
afterEach(async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); vi.unstubAllGlobals(); vi.restoreAllMocks(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

const copies: [string, () => Promise<string>][] = [
  ["a linked folder", async () => { const dir = newDisk(); await flows().writeToFolder(new NodeFilesystem(dir)); return dir; }],
  ["a file for a colleague that is unpacked", async () => { await flows().download({ originals: true }); const dir = newDisk(); await copyTree(h.zip!, new NodeFilesystem(dir)); return dir; }],
  ["a saved file that is unpacked", async () => { await flows().downloadProjectZip(); const dir = newDisk(); await copyTree(h.zip!, new NodeFilesystem(dir)); return dir; }],
];
describe.each(copies)("a stored name that no disk takes, in %s", (_, save) => {
  it("is shorter there, and the library opens from it with every file", async () => {
    const dir = await save(), there = files(dir);
    expect(there).toHaveLength(4 + 2 + 1);
    expect(there).toContain("a/assets/3-short.png"); // a name that a disk takes stays
    for (const name of there.map((p) => p.split("/").at(-1)!)) expect(name.length).toBeLessThanOrEqual(150);
    newBrowser();
    const fs = new NodeFilesystem(dir);
    expect(await createIngestFlows(replaceCtx({ author: () => asClientId("me") })).replaceProjectFrom(await loadLibrary(fs), fs)).toEqual({ missing: [] });
    const { objects } = (await loadLibraryMeta())!.exhibits[0]!;
    const texts = await Promise.all(objects.map(async (o) => (await readAssetBlob("a", o.source.slice("/assets/".length)))!.text()));
    expect(texts).toEqual(["master a1.png", "master bb.mp4", "master rt.png", "master a2.png"]);
    expect(await (await readOriginalBlob("a", objects[0]!.originalName!))!.text()).toBe("as the camera made it");
    expect(objects.map((o) => o.thumbnail !== undefined)).toEqual([true, true, false, false]);
  });
});

it("a later save of the texts only keeps the pictures and the first photo in the folder", async () => {
  const dir = newDisk(), fs = new NodeFilesystem(dir), f = flows(), { receipt } = await f.writeToFolder(fs), first = files(dir), manifest = readFileSync(join(dir, "a/manifest.json"), "utf8");
  expect(receipt).not.toBeNull();
  await f.writeToFolder(fs, { reuse: { receipt: receipt!, reassets: new Set() } });
  expect(files(dir)).toEqual(first);
  expect(readFileSync(join(dir, "a/manifest.json"), "utf8")).toBe(manifest);
  expect(manifest).toContain("archie:originalName");
});

it("an item that goes takes its files out of the folder", async () => {
  const dir = newDisk(), fs = new NodeFilesystem(dir);
  await flows().writeToFolder(fs);
  const { objects, ...exhibit } = META.exhibits[0]!, rest: LibraryMeta = { ...META, exhibits: [{ ...exhibit, objects: objects.slice(2) }] };
  await flows(rest).writeToFolder(fs, { removedObjects: [{ slug: "a", objId: ONE, assetName: `${long}1.png`, originalName: `${long}1.jpg` }, { slug: "a", objId: TWO, assetName: film }] });
  expect(files(dir)).toHaveLength(2);
});

it("a folder that has a picture under both names gives the one that its item names", async () => {
  const dir = newDisk(), fs = new NodeFilesystem(dir), old = `${ONE}-${"a".repeat(222)}.png`; // 253 bytes
  const { objects, ...exhibit } = META.exhibits[0]!, meta: LibraryMeta = { ...META, exhibits: [{ ...exhibit, objects: [{ id: ONE, source: `/assets/${old}`, label: "one", width: 4, height: 4 }] }] };
  await saveAssetFile("a", old, new Blob(["the picture"]));
  await flows(meta).writeToFolder(fs);
  expect(files(dir)).toHaveLength(1);
  writeFileSync(join(dir, "a/assets", old), "an old one, that somebody changed");
  newBrowser();
  await createIngestFlows(replaceCtx({ author: () => asClientId("me") })).replaceProjectFrom(await loadLibrary(fs), fs);
  const [one] = (await loadLibraryMeta())!.exhibits[0]!.objects;
  expect(await (await readAssetBlob("a", one!.source.slice("/assets/".length)))!.text()).toBe("the picture");
});

it("a website has the ids for names, so it never had this fault", async () => {
  const dir = newDisk();
  await flows().downloadForVisitors();
  await copyTree(h.zip!, new NodeFilesystem(dir));
  expect(files(dir).length).toBeGreaterThan(4);
});

it("a file from an older Archie, with the long names in it, gets shorter ones when it opens", async () => {
  const old = new MemoryFilesystem(), { publishLibrary } = await import("@render/core");
  await publishLibrary(old, workingToLibrary(META), () => [], { getAsset: (s, n) => readAssetBlob(s, n), getOriginal: (s, n) => readOriginalBlob(s, n) });
  newBrowser();
  await createIngestFlows(replaceCtx({ author: () => asClientId("me") })).replaceProjectFrom(await loadLibrary(old), old);
  const { objects } = (await loadLibraryMeta())!.exhibits[0]!;
  for (const { source, originalName = "" } of objects) expect(Math.max(source.length, originalName.length)).toBeLessThan(160);
  expect(await (await readAssetBlob("a", objects[0]!.source.slice("/assets/".length)))!.text()).toBe("master a1.png");
  expect(await (await readOriginalBlob("a", objects[0]!.originalName!))!.text()).toBe("as the camera made it");
});
