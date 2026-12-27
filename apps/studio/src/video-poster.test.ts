// The poster of a video is a JPEG that Studio stores under the video's name. It must stay a JPEG in every copy,
// and be served as one. The store, the flows and the writer are the desktop's, over a real disk; the converter
// is not.
import { mkdtempSync, rmSync } from "node:fs";
import { resolveObjectURL } from "node:buffer";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, TauriFilesystem, collectFiles, workingToLibrary, type FileContent, type FsDirectory } from "@render/core";

const h = vi.hoisted(() => ({ root: "", out: null as null | MemoryFilesystem, converted: [] as string[] }));
vi.mock("./tauri-fs.js", async (original) => {
  const { diskBridge } = await import("./fake-tauri-disk.js");
  return {
    ...(await original<typeof import("./tauri-fs.js")>()),
    isTauri: () => true, defaultLibraryRoot: async () => h.root,
    makeTauriFilesystem: async (root: string) => new TauriFilesystem(diskBridge(), root),
  };
});
vi.mock("./video-transcode.js", async (original) => ({ ...(await original<typeof import("./video-transcode.js")>()), probeVideoEncoders: async () => ({ ffmpeg: true, h264: true, vp9: true, aac: true, opus: true }) }));
vi.mock("./video-sidecar-bridge.js", () => ({ transcodeVideoViaTempFile: async (file: Blob) => { const text = await file.text(); h.converted.push(text); return new Blob([`CONVERTED(${text})`]); } }));
vi.mock("./folder-backend.js", async (original) => ({ ...(await original<typeof import("./folder-backend.js")>()), pickFolderBinding: async () => ({ fs: (h.out = new MemoryFilesystem()), name: "site" }) }));

import { publishDeps } from "./fake-publish-deps.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { copyMediaFrom, readThumbUrl, saveAssetFile, saveLibraryMeta, saveThumbFile, type LibraryMeta } from "./store.js";
import type { QualityTier } from "./publish-tier.js";

h.root = mkdtempSync(join(tmpdir(), "archie-poster-"));
afterAll(() => rmSync(h.root, { recursive: true }));

const META: LibraryMeta = { title: "L", exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [
  { id: "o1", source: "/assets/o1-talk.mov", thumbnail: "/assets-thumb/o1-talk.mov", label: "talk", mediaType: "video", duration: 1 },
] }] };

beforeEach(async () => {
  h.converted = [];
  stubLocalStorage();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await saveLibraryMeta(META);
  await saveAssetFile("a", "o1-talk.mov", new Blob(["film"]));
  await saveThumbFile("a", "o1-talk.mov", new Blob(["poster"]));
});

async function media(fs: MemoryFilesystem): Promise<Record<string, string>> {
  const files: Record<string, FileContent> = await collectFiles(await fs.root());
  return Object.fromEntries(Object.entries(files).filter(([path]) => path.startsWith("a/assets")).map(([path, b]) => [path, Buffer.from((b as { base64: string }).base64, "base64").toString()]));
}
async function publish(tier: QualityTier): Promise<MemoryFilesystem> {
  const flows = createPublishFlows(publishDeps(() => workingToLibrary(META)));
  flows.setTier(tier);
  await flows.localPublishFolder();
  return h.out!;
}

it.each<[QualityTier, Record<string, string>]>([
  ["archival", { "a/assets/o1-talk.mov": "film", "a/assets-thumb/o1-talk.mov.jpg": "poster" }],
  ["web", { "a/assets/o1-talk.mp4": "CONVERTED(film)", "a/assets-thumb/o1-talk.mp4.jpg": "poster" }],
])("a %s publish sends the poster as it is, under a picture's name", async (tier, expected) => {
  expect(await media(await publish(tier))).toEqual(expected);
  expect(h.converted).toEqual(tier === "web" ? ["film"] : []);
});

it("shows the stored poster as a picture after a restart", async () => {
  const url = await readThumbUrl("a", "o1-talk.mov");
  expect(resolveObjectURL(url!)!.type).toBe("image/jpeg");
});

const write = async (dir: FsDirectory, name: string, text: string) => { const w = await (await dir.getFile(name, { create: true })).writable(); await w.write(text); await w.close(); };
async function reopened(site: MemoryFilesystem): Promise<Record<string, string>> {
  const project = new MemoryFilesystem();
  expect(await copyMediaFrom(await site.root(), await project.root(), "a")).toEqual([]);
  const files: Record<string, FileContent> = await collectFiles(await project.root());
  return Object.fromEntries(Object.entries(files).map(([path, b]) => [path.replace("exhibits/a/", ""), Buffer.from((b as { base64: string }).base64, "base64").toString()]));
}

it.each<[string, (thumbs: FsDirectory) => Promise<void>]>([
  ["a published copy", async () => {}],
  ["a copy from an older Archie", async (thumbs) => { await thumbs.remove("o1-talk.mp4.jpg"); await write(thumbs, "o1-talk.mp4", "poster"); }],
  // What an older desktop left at Web quality is not a picture.
  ["a folder that has both", (thumbs) => write(thumbs, "o1-talk.mp4", "a video of one frame")],
])("opening %s gives the video its poster", async (_name, change) => {
  const site = await publish("web");
  await change(await (await (await site.root()).getDirectory("a")).getDirectory("assets-thumb"));
  expect(await reopened(site)).toEqual({ "assets/o1-talk.mp4": "CONVERTED(film)", "assets-thumb/o1-talk.mp4": "poster" });
});

it("opening a published copy leaves the thumbnail of a photo alone, whatever the photo is called", async () => {
  const site = await publish("web");
  const exhibit = await (await site.root()).getDirectory("a");
  for (const dir of ["assets", "assets-thumb"]) await write(await exhibit.getDirectory(dir), "o2-frame.mp4.jpg", dir);
  expect(await reopened(site)).toMatchObject({ "assets/o2-frame.mp4.jpg": "assets", "assets-thumb/o2-frame.mp4.jpg": "assets-thumb" });
});
