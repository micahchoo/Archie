// The publish tiler reads a file whole and decodes it only to learn whether it is large enough to tile.
// These tests pin when that work is skipped, and that a file which does need tiles still gets them.
// They go through the folder publish: real projection, real writer, real tree. Only the browser's own
// steps (stored bytes, decode, WebP encode, slice) are stubbed, because jsdom has none of them.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryFilesystem, collectFiles, asLibraryId, asExhibitId, asObjectId, type AObject, type Library } from "@render/core";

const h = vi.hoisted(() => ({
  /** Stored name → the file's REAL content, whatever the model declares about it. */
  store: {} as Record<string, string>,
  /** Names whose bytes were read whole during the publish. */
  wholeReads: [] as string[],
  decodes: 0,
  encodeCalls: 0,
  /** Which encode calls throw, by 1-based call number. */
  encodeThrows: (_call: number): boolean => false,
  picked: null as MemoryFilesystem | null,
}));

/** A stored file. The content reads `name|width|height|kind`; only the kind "img" decodes. */
class StoredFile extends Blob {
  constructor(private readonly content: string, type = "") { super([content], { type }); }
  override async arrayBuffer(): Promise<ArrayBuffer> {
    h.wholeReads.push(this.content.split("|")[0]!);
    return super.arrayBuffer();
  }
}

vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  readAssetBlob: async (_slug: string, name: string) => (h.store[name] ? new StoredFile(h.store[name]) : null),
  readThumbBytes: async () => null,
}));

vi.mock("./bake-async.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./bake-async.js")>()),
  bakeDisplayMasterAsync: async (src: Blob, { maxDim }: { maxDim: number }) => {
    if (h.encodeThrows(++h.encodeCalls)) throw new Error("no canvas");
    const [name, w, ht] = (await src.text()).split("|");
    const k = Math.min(1, maxDim / Math.max(Number(w), Number(ht)));
    const width = Math.round(Number(w) * k), height = Math.round(Number(ht) * k);
    return { blob: new StoredFile(`${name}|${width}|${height}|img`, "image/webp"), width, height };
  },
}));

vi.mock("./dzi-slice-pool.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./dzi-slice-pool.js")>()),
  sliceToDziAuto: async (_blob: Blob, width: number, height: number, filesPath: string) => ({
    descriptor: { kind: "dzi", width, height, tileSize: 254, overlap: 1, format: "jpg", filesPath },
    tiles: new Map([["0/0_0.jpg", new Blob([`${width}x${height}`])]]),
  }),
}));

vi.mock("./folder-backend.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./folder-backend.js")>()),
  pickFolderBinding: async () => ({ fs: (h.picked = new MemoryFilesystem()), name: "site" }),
}));

import { createPublishFlows } from "./publish-flows.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";

type Item = { name: string; real: [number, number] | "av" } & Partial<Pick<AObject, "width" | "height" | "mediaType" | "format">>;

function libraryOf(...items: Item[]): Library {
  h.store = Object.fromEntries(items.map(({ name, real }) => [name, real === "av" ? `${name}|0|0|av` : `${name}|${real[0]}|${real[1]}|img`]));
  return {
    id: asLibraryId("lib"), title: "L",
    exhibits: [{
      id: asExhibitId("ex"), slug: "ex", title: "E",
      objects: items.map(({ name, real: _real, ...declared }, i) => ({ id: asObjectId(`o${i}`), source: `/assets/${name}`, label: name, ...declared })),
    }],
  };
}

type Flows = ReturnType<typeof createPublishFlows>;
const flowsFor = (lib: Library): Flows => createPublishFlows(publishDeps(() => lib));

/** Publish to a folder. Returns what the publish cost, and the size each pyramid was cut at.
 *  The in-memory folder reads each file whole once, to store it. A second read of a file is the tiler's. */
async function publish(flows: Flows, tier: "archival" | "web") {
  h.wholeReads = [];
  h.decodes = 0;
  h.encodeCalls = 0;
  flows.setTier(tier);
  await flows.localPublishFolder();
  const fs = h.picked!;
  const cost = { decodes: h.decodes, wholeReads: [...h.wholeReads].sort() }; // before collectFiles, which reads every file
  const pyramids: Record<string, string> = {};
  for (const [path, c] of Object.entries(await collectFiles(await fs.root()))) {
    const dir = /^ex\/(.+)_files\//.exec(path)?.[1];
    if (dir) pyramids[dir] = "text" in c ? c.text : Buffer.from(c.base64, "base64").toString("utf8");
  }
  return { ...cost, pyramids };
}

beforeEach(() => {
  h.encodeThrows = () => false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubGlobal("createImageBitmap", async (b: Blob) => {
    h.decodes++;
    const [, w, ht, kind] = (await b.text()).split("|");
    if (kind !== "img") throw new DOMException("not an image", "InvalidStateError");
    return { width: Number(w), height: Number(ht), close() {} };
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("the tiler leaves alone a file that cannot need tiles", () => {
  for (const tier of ["archival", "web"] as const) {
    it(`${tier}: sound and video are not read again or decoded`, async () => {
      const lib = libraryOf(
        { name: "clip.mp4", real: "av", mediaType: "video", width: 1920, height: 1080 },
        { name: "talk.wav", real: "av", mediaType: "sound" },
        { name: "untyped.mp3", real: "av" }, // no mediaType: the file's own type says it
      );
      expect(await publish(flowsFor(lib), tier)).toEqual({ decodes: 0, wholeReads: ["clip.mp4", "talk.wav", "untyped.mp3"], pyramids: {} });
    });
  }

  it("web: an image the tier re-encoded is not read again or decoded", async () => {
    const lib = libraryOf({ name: "plate.jpg", real: [6000, 4000], width: 6000, height: 4000 });
    expect(await publish(flowsFor(lib), "web")).toEqual({ decodes: 0, wholeReads: ["plate.jpg"], pyramids: {} });
    expect(h.encodeCalls, "nothing was encoded, so the skip proves nothing").toBe(1);
  });
});

describe("a file that needs tiles still gets them", () => {
  it("web: an image whose encode throws ships its original, and the original is tiled", async () => {
    h.encodeThrows = () => true;
    const lib = libraryOf({ name: "plate.jpg", real: [6000, 4000], width: 6000, height: 4000 });
    expect((await publish(flowsFor(lib), "web")).pyramids).toEqual({ "plate.webp": "6000x4000" });
  });

  it("an image larger than its declared size is tiled at its real size", async () => {
    const lib = libraryOf({ name: "plate.jpg", real: [8000, 5600], width: 1000, height: 700 });
    expect((await publish(flowsFor(lib), "archival")).pyramids).toEqual({ "plate.jpg": "8000x5600" });
  });

  it("an image declared with a video format is tiled", async () => {
    const lib = libraryOf({ name: "plate.jpg", real: [8000, 5600], format: "video/mp4" });
    expect((await publish(flowsFor(lib), "archival")).pyramids).toEqual({ "plate.jpg": "8000x5600" });
  });

  // A stored .webp keeps its name in both tiers, so a record that outlived its run would match here.
  it("a later archival publish does not reuse what a web publish recorded", async () => {
    const flows = flowsFor(libraryOf({ name: "plate.webp", real: [6000, 4000], width: 6000, height: 4000 }));
    expect((await publish(flows, "web")).pyramids).toEqual({});
    expect((await publish(flows, "archival")).pyramids).toEqual({ "plate.webp": "6000x4000" });
  });

  it("a later web publish whose encode throws does not reuse it either", async () => {
    const flows = flowsFor(libraryOf({ name: "plate.jpg", real: [6000, 4000], width: 6000, height: 4000 }));
    expect((await publish(flows, "web")).pyramids).toEqual({});
    h.encodeThrows = () => true;
    expect((await publish(flows, "web")).pyramids).toEqual({ "plate.webp": "6000x4000" });
  });

  it("two objects share one file and only one encode succeeds: the original is still tiled", async () => {
    h.encodeThrows = (call) => call === 2;
    const plate: Item = { name: "plate.jpg", real: [6000, 4000], width: 6000, height: 4000 };
    expect((await publish(flowsFor(libraryOf(plate, plate)), "web")).pyramids).toEqual({ "plate.webp": "6000x4000" });
  });

  it("a mixed library gets the same pyramids in both tiers as when every file was decoded", async () => {
    const flows = flowsFor(libraryOf(
      { name: "small.jpg", real: [3000, 2000], width: 3000, height: 2000 },
      { name: "big.jpg", real: [6000, 4000], width: 6000, height: 4000 },
      { name: "edge.png", real: [4096, 10], width: 4096, height: 10 },
      { name: "over.png", real: [4097, 10], width: 4097, height: 10 },
      { name: "still.gif", real: [5000, 10], width: 5000, height: 10 }, // the web tier ships a GIF as it is
      { name: "clip.mp4", real: "av", mediaType: "video" },
      { name: "talk.wav", real: "av", mediaType: "sound" },
    ));
    expect((await publish(flows, "archival")).pyramids).toEqual({ "big.jpg": "6000x4000", "over.png": "4097x10", "still.gif": "5000x10" });
    expect((await publish(flows, "web")).pyramids).toEqual({ "still.gif": "5000x10" });
  });
});
