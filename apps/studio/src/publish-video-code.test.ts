// The code that converts video is 134 KB. A library without a video must not wait for it: not at the size check of the
// publish window, not at a publish at Web quality, and not at the size check of the single file.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryFilesystem, collectFiles, asLibraryId, asExhibitId, asObjectId, type AObject, type Library } from "@render/core";

const h = vi.hoisted(() => ({ asked: 0, converted: 0, stored: 1_000, picked: null as MemoryFilesystem | null }));

// `video-muxer.js` is the part that costs 134 KB. The question itself (`probeBrowserVideoCaps`) stays the real one.
vi.mock("./video-muxer.js", () => ({
  canEncodeVideo: async (codec: string) => { if (codec === "vp9") h.asked++; return true; },
  canEncodeAudio: async () => true,
}));
vi.mock("./video-transcode-web.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./video-transcode-web.js")>()),
  transcodeVideoInBrowser: async () => { h.converted++; return new Blob(["CONVERTED"], { type: "video/mp4" }); },
}));
vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  assetSize: async () => h.stored,
  readAssetBlob: async (_slug: string, name: string) => new Blob([`RAW:${name}`]),
  readThumbBytes: async () => null,
}));
vi.mock("./bake-async.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bake-async.js")>()),
  bakeDisplayMasterAsync: async () => ({ blob: new Blob(["WEBP"], { type: "image/webp" }), width: 2400, height: 1600 }),
}));
vi.mock("./folder-backend.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./folder-backend.js")>()),
  pickFolderBinding: async () => ({ fs: (h.picked = new MemoryFilesystem()), name: "site" }),
}));

import { createPublishFlows } from "./publish-flows.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";

type Item = Omit<AObject, "id" | "label">;
const PICTURE: Item = { source: "/assets/plate.jpg", format: "image/jpeg", width: 1200, height: 900 };
const SOUND: Item = { source: "/assets/talk.wav", format: "audio/wav", mediaType: "sound", duration: 60 };
const VIDEO: Item = { source: "/assets/film.mov", format: "video/quicktime", mediaType: "video", duration: 10 };
const libraryOf = (...items: Item[]): Library => ({
  id: asLibraryId("lib"), title: "L",
  exhibits: [{ id: asExhibitId("ex"), slug: "ex", title: "E", objects: items.map((o, i) => ({ ...o, id: asObjectId(`o${i}`), label: `Item ${i}` })) }],
});
const flowsFor = (library: () => Library) => {
  const flows = createPublishFlows(publishDeps(library));
  flows.setTier("web");
  return flows;
};
const publishedFiles = async (flows: ReturnType<typeof flowsFor>) => {
  await flows.localPublishFolder();
  return Object.keys(await collectFiles(await h.picked!.root()));
};

beforeEach(() => {
  h.asked = 0;
  h.converted = 0;
  h.stored = 50_000_000;
  h.picked = null;
  vi.stubGlobal("VideoEncoder", class {});
  vi.stubGlobal("AudioEncoder", class {});
});
afterEach(() => vi.unstubAllGlobals());

describe("a library without a video never asks for the video code", () => {
  for (const [what, items] of [
    ["pictures", [PICTURE]],
    ["sound", [SOUND]],
    ["a hidden video", [PICTURE, { ...VIDEO, hidden: true }]],
  ] as const) {
    it(`${what}: at the size check of the window`, async () => {
      const flows = flowsFor(() => libraryOf(...items));
      const probe = await flows.probeLibrary();
      expect(probe!.folder.mediaFiles).toBe(1);
      expect(flows.videoTell).toBe("");
      expect(h.asked).toBe(0);
    });

    it(`${what}: at a publish at Web quality`, async () => {
      expect((await publishedFiles(flowsFor(() => libraryOf(...items)))).some((f) => f.startsWith("ex/assets/"))).toBe(true);
      expect(h.asked).toBe(0);
    });
  }

  it("sound: at the size check of the single file", async () => {
    h.stored = 5_000_000_000;
    expect(await flowsFor(() => libraryOf(SOUND)).exportSelfContained()).toMatchObject({ ok: false, reason: "too-large" });
    expect(h.asked).toBe(0);
  });
});

describe("a library with a video asks for it, and counts and converts as before", () => {
  const { mediaType: _kind, ...formatOnly } = VIDEO;
  const { format: _format, ...kindOnly } = VIDEO;
  for (const [what, video] of [
    ["a stored video", VIDEO],
    ["a video with a format and no kind", formatOnly],
    ["a video with a kind and no format", kindOnly],
  ] as const) {
    it(`${what}: its size at Web quality is that of the converted video`, async () => {
      const { tiers } = (await flowsFor(() => libraryOf(PICTURE, video)).probeLibrary())!;
      expect(h.asked).toBe(1);
      expect(tiers.archival.bytesByMedia.video).toBe(50_000_000);
      expect(tiers.web.bytesByMedia.video).toBeGreaterThan(0);
      expect(tiers.web.bytesByMedia.video).toBeLessThan(10_000_000);
    });

    it(`${what}: a publish at Web quality converts it`, async () => {
      expect(await publishedFiles(flowsFor(() => libraryOf(PICTURE, video)))).toContainEqual(expect.stringMatching(/^ex\/assets\/[^/]+\.mp4$/));
      expect(h.converted).toBe(1);
    });
  }

  // The numbers go by the format before the name, so the question must too.
  it("a video that only its format tells: its size at Web quality is that of the converted video", async () => {
    const { tiers } = (await flowsFor(() => libraryOf({ ...formatOnly, source: "/assets/film" })).probeLibrary())!;
    expect(h.asked).toBe(1);
    expect(tiers.web.bytesByMedia.video).toBeLessThan(10_000_000);
  });

  it("a stored video that only its file name tells: a publish at Web quality converts it", async () => {
    expect(await publishedFiles(flowsFor(() => libraryOf({ source: "/assets/film.mov" })))).toContainEqual(expect.stringMatching(/^ex\/assets\/[^/]+\.mp4$/));
    expect(h.converted).toBe(1);
  });

  it("a linked video counts as one, at the window and at a publish", async () => {
    const linked = libraryOf({ source: "https://example.org/film.mp4", mediaType: "video", duration: 10, width: 1280, height: 720 });
    await flowsFor(() => linked).probeLibrary();
    expect(h.asked).toBe(1);
    await publishedFiles(flowsFor(() => linked));
    expect(h.asked).toBe(2);
    expect(h.converted).toBe(0);
  });

  it("a video: the size check of the single file is that of the converted video", async () => {
    h.stored = 5_000_000_000;
    const tooLarge = await flowsFor(() => libraryOf({ ...VIDEO, duration: 36_000 })).exportSelfContained();
    expect(tooLarge).toMatchObject({ ok: false, reason: "too-large" });
    expect(h.asked).toBe(1);
  });

  it("a browser that cannot convert says so when there is a video", async () => {
    vi.stubGlobal("VideoEncoder", undefined);
    const flows = flowsFor(() => libraryOf(VIDEO));
    await flows.probeLibrary();
    expect(flows.videoTell).toContain("1 video");
  });

  it("a video that is added while the window is open is converted at the publish", async () => {
    let items: Item[] = [PICTURE];
    const flows = flowsFor(() => libraryOf(...items));
    await flows.probeLibrary();
    expect(h.asked).toBe(0);
    items = [PICTURE, VIDEO];
    expect(await publishedFiles(flows)).toContainEqual(expect.stringMatching(/^ex\/assets\/[^/]+\.mp4$/));
    expect(h.asked).toBe(1);
    expect(h.converted).toBe(1);
  });
});
