// A video is converted once while the page is open, however often it is previewed or published. The store, the
// flows and the writer are the desktop's, over a real disk; the converter is not.
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, TauriFilesystem, collectFiles, workingToLibrary, type FileContent } from "@render/core";

const h = vi.hoisted(() => ({
  root: "", library: "one" as string | null, outs: [] as MemoryFilesystem[], converted: [] as string[],
  convert: async (text: string): Promise<Blob> => new Blob([`WEB(${text})`]),
}));
vi.mock("./tauri-fs.js", async (original) => {
  const { diskBridge } = await import("./fake-tauri-disk.js");
  return {
    ...(await original<typeof import("./tauri-fs.js")>()),
    isTauri: () => true, defaultLibraryRoot: async () => h.root,
    makeTauriFilesystem: async (root: string) => new TauriFilesystem(diskBridge(), root),
  };
});
vi.mock("./open-library.js", async (original) => ({ ...(await original<typeof import("./open-library.js")>()), openLibraryId: () => h.library, assertSameLibrary: () => {}, libraryIsKnown: () => false }));
vi.mock("./video-transcode.js", async (original) => ({ ...(await original<typeof import("./video-transcode.js")>()), probeVideoEncoders: async () => ({ ffmpeg: true, h264: true, vp9: true, aac: true, opus: true }) }));
vi.mock("./video-sidecar-bridge.js", () => ({ transcodeVideoViaTempFile: async (file: Blob) => { const text = await file.text(); h.converted.push(text); return h.convert(text); } }));
vi.mock("./folder-backend.js", async (original) => ({ ...(await original<typeof import("./folder-backend.js")>()), pickFolderBinding: async () => { const fs = new MemoryFilesystem(); h.outs.push(fs); return { fs, name: "site" }; } }));

import { createConvertedVideos } from "./converted-videos.js";
import { publishDeps } from "./fake-publish-deps.js";
import { WEB_TIER_H264 } from "./video-profiles.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { saveAssetFile, saveLibraryMeta, type LibraryMeta } from "./store.js";

h.root = mkdtempSync(join(tmpdir(), "archie-once-"));
afterAll(() => rmSync(h.root, { recursive: true }));

const film = (id: string) => ({ id, source: `/assets/${id}.mp4`, label: id, mediaType: "video" as const, duration: 1 });
const meta = (...ids: string[]): LibraryMeta => ({ title: "L", exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: ids.map(film) }] });
const put = (id: string, text: string) => saveAssetFile("a", `${id}.mp4`, new Blob([text]));
async function studio(m: LibraryMeta, keep?: number) {
  await saveLibraryMeta(m);
  let now = m;
  const flows = createPublishFlows(publishDeps(() => workingToLibrary(now)), ...(keep === undefined ? [] : [{ keptVideoBytes: keep }]));
  flows.setTier("web");
  return { flows, show: (next: LibraryMeta) => { now = next; flows.libraryChanged(next); } };
}
async function videos(fs: MemoryFilesystem): Promise<Record<string, string>> {
  const files: Record<string, FileContent> = await collectFiles(await fs.root());
  return Object.fromEntries(Object.entries(files).filter(([p]) => p.startsWith("a/assets/")).map(([p, b]) => [p.slice("a/assets/".length), Buffer.from((b as { base64: string }).base64, "base64").toString()]));
}
type Flows = Awaited<ReturnType<typeof studio>>["flows"];
async function publish(flows: Flows): Promise<Record<string, string>> {
  await flows.localPublishFolder();
  return videos(h.outs.at(-1)!);
}

beforeEach(async () => {
  Object.assign(h, { library: "one", outs: [], converted: [], convert: async (text: string) => new Blob([`WEB(${text})`]) });
  stubLocalStorage();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await put("o1", "film");
});

it("a preview and two publishes convert a video once, with the same result", async () => {
  const { flows } = await studio(meta("o1"));
  expect(await videos((await flows.previewTree()).fs as MemoryFilesystem)).toEqual({ "o1.mp4": "WEB(film)" });
  expect(await publish(flows)).toEqual({ "o1.mp4": "WEB(film)" });
  expect(await publish(flows)).toEqual({ "o1.mp4": "WEB(film)" });
  expect(h.converted).toEqual(["film"]);
});

it("two publishes at the same time share one conversion, and both are whole", async () => {
  const { flows } = await studio(meta("o1"));
  await Promise.all([flows.localPublishFolder(), flows.localPublishFolder()]);
  expect(await Promise.all(h.outs.map(videos))).toEqual([{ "o1.mp4": "WEB(film)" }, { "o1.mp4": "WEB(film)" }]);
  expect(h.converted).toEqual(["film"]);
});

it("says again that a file may still show where it was taken", async () => {
  const { flows } = await studio(meta("o1")); // "film" is of no kind that Archie can look into
  await publish(flows);
  expect(flows.placeDoubts).toEqual([{ exhibitSlug: "a", name: "o1.mp4" }]);
  await publish(flows);
  expect(h.converted).toEqual(["film"]);
  expect(flows.placeDoubts).toEqual([{ exhibitSlug: "a", name: "o1.mp4" }]);
});

it.each<[string, () => void]>([
  ["another size", () => writeFileSync(join(h.root, "exhibits/a/assets/o1.mp4"), "longer film")],
  ["the same size and another time", () => { const p = join(h.root, "exhibits/a/assets/o1.mp4"); writeFileSync(p, "FILM"); utimesSync(p, 1, 1); }],
])("converts a file again that changed on the disk to %s", async (_name, change) => {
  const { flows } = await studio(meta("o1"));
  await publish(flows);
  change();
  await publish(flows);
  expect(h.converted).toHaveLength(2);
  expect(await publish(flows)).toEqual({ "o1.mp4": `WEB(${h.converted[1]!})` });
  expect(h.converted).toHaveLength(2);
});

it.each<[string, () => Promise<Blob>]>([
  ["failed", async () => { throw new Error("no"); }],
  ["came back empty", async () => new Blob([])],
])("does not keep a conversion that %s", async (_name, convert) => {
  const { flows } = await studio(meta("o1"));
  const good = h.convert;
  h.convert = convert;
  await publish(flows);
  h.convert = good;
  expect(await publish(flows)).toEqual({ "o1.mp4": "WEB(film)" });
  expect(flows.tierFallbackReasons).toEqual({});
});

// One after the other: a publish converts its videos at the same time, so there the oldest is a matter of luck.
it("keeps no more than its limit, and lets the oldest go first", async () => {
  const kept = createConvertedVideos(2);
  const converted: string[] = [];
  const ask = (name: string) => kept.once({ library: "one", slug: "a", name, file: new File(["film"], name, { lastModified: 1 }), target: WEB_TIER_H264 }, async () => {
    converted.push(name);
    return { video: new Blob(["W"]), unsure: false };
  });
  for (const name of ["o1", "o2", "o3", "o3", "o2", "o1"]) await ask(name);
  expect(converted).toEqual(["o1", "o2", "o3", "o1"]);
});

it("publishes every video of a library that is over the limit", async () => {
  await put("o2", "FILM"); await put("o3", "Film");
  const { flows } = await studio(meta("o1", "o2", "o3"), "WEB(film)".length * 2);
  const whole = { "o1.mp4": "WEB(film)", "o2.mp4": "WEB(FILM)", "o3.mp4": "WEB(Film)" };
  expect(await publish(flows)).toEqual(whole);
  expect(await publish(flows)).toEqual(whole);
});

it("a video over the limit is not kept, and does not push out the others", async () => {
  await put("o2", "a much longer film");
  const { flows } = await studio(meta("o1", "o2"), "WEB(film)".length);
  await publish(flows);
  h.converted = [];
  await publish(flows);
  expect(h.converted).toEqual(["a much longer film"]);
});

it("lets a video go when its object is removed or another library is opened", async () => {
  const { flows, show } = await studio(meta("o1"));
  await publish(flows);
  show({ ...meta("o1"), title: "renamed" });
  await publish(flows);
  expect(h.converted).toHaveLength(1);
  show(meta()); show(meta("o1"));
  await publish(flows);
  expect(h.converted).toHaveLength(2);
  h.library = "two"; show(meta("o1")); // the same names, in another library
  await publish(flows);
  expect(h.converted).toHaveLength(3);
});

it("does not keep a video whose object is removed while it is converted", async () => {
  const { flows, show } = await studio(meta("o1"));
  h.convert = async (text) => { show(meta()); show(meta("o1")); return new Blob([`WEB(${text})`]); };
  await publish(flows);
  await publish(flows);
  expect(h.converted).toHaveLength(2);
});
