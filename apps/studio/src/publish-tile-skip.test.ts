// The publish tiler reads a file whole and decodes it only to learn whether it is large enough to tile.
// These tests pin when that work is skipped, and that a file which does need tiles still gets them.
// They go through the folder publish: real projection, real writer, real tree. Only the browser's own
// steps (stored bytes, decode, WebP encode, slice) are stubbed, because jsdom has none of them.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryFilesystem, collectFiles, asLibraryId, asExhibitId, asObjectId, type AObject, type Library } from "@render/core";

const h = vi.hoisted(() => ({
  /** Stored name → the file's REAL content, whatever the model declares about it. */
  store: {} as Record<string, string>,
  /** Stored name → real image header bytes in front of that content. */
  heads: {} as Record<string, Uint8Array>,
  /** Names whose bytes were read whole during the publish. */
  wholeReads: [] as string[],
  decodes: 0,
  encodeCalls: 0,
  /** Which encode calls throw, by 1-based call number. */
  encodeThrows: (_call: number): boolean => false,
  picked: null as MemoryFilesystem | null,
}));

/** A stored file. The content reads `name|width|height|kind`; only the kind "img" decodes. A file with a
 *  header has it in front, and the header may disagree with what decodes. */
class StoredFile extends Blob {
  constructor(private readonly content: string, type = "", head?: Uint8Array) { super(head ? [head as BlobPart, "\0", content] : [content], { type }); }
  override async arrayBuffer(): Promise<ArrayBuffer> {
    h.wholeReads.push(this.content.split("|")[0]!);
    return super.arrayBuffer();
  }
}

vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  readAssetBlob: async (_slug: string, name: string) => (h.store[name] ? new StoredFile(h.store[name], "", h.heads[name]) : null),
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

type Item = { name: string; real: [number, number] | "av" | "damaged"; head?: Uint8Array } & Partial<Pick<AObject, "width" | "height" | "mediaType" | "format">>;

/** By the number in the id: a website names a file by the id of its item (ADR-0034), and these tests by its stored name. */
let names: string[] = [];
function libraryOf(...items: Item[]): Library {
  names = items.map((i) => i.name);
  h.store = Object.fromEntries(items.map(({ name, real }) => [name, typeof real === "string" ? `${name}|0|0|${real}` : `${name}|${real[0]}|${real[1]}|img`]));
  h.heads = Object.fromEntries(items.flatMap(({ name, head }) => (head ? [[name, head]] : [])));
  return {
    id: asLibraryId("lib"), title: "L",
    exhibits: [{
      id: asExhibitId("ex"), slug: "ex", title: "E",
      objects: items.map(({ name, real: _real, head: _head, ...declared }, i) => ({ id: asObjectId(`o${i}`), source: `/assets/${name}`, label: name, ...declared })),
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
    if (dir) pyramids[names[Number(/^o(\d+)\./.exec(dir)![1])]!] = "text" in c ? c.text : Buffer.from(c.bytes).toString("utf8");
  }
  return { ...cost, pyramids };
}

beforeEach(() => {
  h.encodeThrows = () => false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubGlobal("createImageBitmap", async (b: Blob) => {
    h.decodes++;
    const [, w, ht, kind] = (await b.text()).split("\0").at(-1)!.split("|");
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

/** The start of a JPEG and of a GIF, up to the size. */
const jpegHead = (w: number, ht: number) => Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 0xff, 0xc0, 0, 17, 8, ht >> 8, ht & 255, w >> 8, w & 255, 3);
const gifHead = (w: number, ht: number) => Uint8Array.of(0x47, 0x49, 0x46, 0x38, 0x39, 0x61, w & 255, w >> 8, ht & 255, ht >> 8);

describe("a header may say that an image is small, and nothing else", () => {
  const plate = (real: Item["real"], head: Uint8Array, declared: Partial<Item> = {}) => libraryOf({ name: "plate.jpg", real, head, ...declared });

  it("a small JPEG at full quality is not decoded, and not read whole to see that", async () => {
    // The one read is the copy into the folder.
    expect(await publish(flowsFor(plate([640, 400], jpegHead(640, 400))), "archival")).toEqual({ decodes: 0, wholeReads: ["plate.jpg"], pyramids: {} });
  });

  it("a size that stands far into the file is found as well", async () => {
    const start = jpegHead(640, 400), long = new Uint8Array(200_000); // three segments of 60 KB before the size
    long.set(start.subarray(0, 20));
    for (const at of [20, 60_020, 120_020]) long.set([0xff, 0xe2, 59_998 >> 8, 59_998 & 255], at);
    long.set(start.subarray(20), 180_020);
    expect(await publish(flowsFor(plate([640, 400], long)), "archival")).toMatchObject({ decodes: 0, pyramids: {} });
  });

  it("4096 px is not decoded, and 4097 px is", async () => {
    expect((await publish(flowsFor(plate([4096, 300], jpegHead(4096, 300))), "archival")).decodes).toBe(0);
    expect(await publish(flowsFor(plate([4097, 300], jpegHead(4097, 300))), "archival")).toMatchObject({ decodes: 1, pyramids: { "plate.jpg": "4097x300" } });
    expect(await publish(flowsFor(plate([300, 4097], jpegHead(300, 4097))), "archival")).toMatchObject({ decodes: 1, pyramids: { "plate.jpg": "300x4097" } });
  });

  it("a small stored size does not matter when the header says large", async () => {
    const lib = plate([5000, 3000], jpegHead(5000, 3000), { width: 640, height: 400 });
    expect((await publish(flowsFor(lib), "archival")).pyramids).toEqual({ "plate.jpg": "5000x3000" });
  });

  it("tiles are cut at the decoded size, not at the size in the header", async () => {
    expect((await publish(flowsFor(plate([6000, 4000], jpegHead(5000, 3000))), "archival")).pyramids).toEqual({ "plate.jpg": "6000x4000" });
  });

  it("the content decides the type, not the name: a GIF called .jpg is decoded", async () => {
    expect((await publish(flowsFor(plate([640, 400], gifHead(640, 400))), "archival")).decodes).toBe(1);
  });

  // The receipt lets the next folder save skip unchanged images. A failed decode withholds it.
  it("a damaged image withholds the folder receipt only when it is large", async () => {
    const receiptOf = async (head: Uint8Array) => (await flowsFor(plate("damaged", head)).writeToFolder(new MemoryFilesystem())).receipt;
    expect(await receiptOf(jpegHead(640, 400))).not.toBeNull();
    expect(await receiptOf(jpegHead(5000, 3000))).toBeNull();
  });
});

describe("a file that needs tiles still gets them", () => {
  it("web: an image whose encode throws ships its original, and the original is tiled", async () => {
    h.encodeThrows = () => true;
    const lib = libraryOf({ name: "plate.jpg", real: [6000, 4000], width: 6000, height: 4000 });
    expect((await publish(flowsFor(lib), "web")).pyramids).toEqual({ "plate.jpg": "6000x4000" });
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
    h.store["plate.jpg"] = "plate.jpg|16000|4000|img"; // another file: an unchanged one is not converted again
    h.encodeThrows = () => true;
    expect((await publish(flows, "web")).pyramids).toEqual({ "plate.jpg": "16000x4000" });
  });

  // Two answers for one file would write it twice under one name when the stored file is a .webp already.
  it("two objects that share one file share one conversion, and one failure", async () => {
    h.encodeThrows = (call) => call === 1;
    const plate: Item = { name: "plate.webp", real: [6000, 4000], width: 6000, height: 4000 };
    expect((await publish(flowsFor(libraryOf(plate, plate)), "web")).pyramids).toEqual({ "plate.webp": "6000x4000" });
    expect(h.encodeCalls).toBe(1);
  });

  // The second one asks long after the first has its answer, because only a few files are copied at one time.
  it("two objects that share one file share one failure, also with many items between them", async () => {
    h.encodeThrows = (call) => call === 1;
    const plate: Item = { name: "plate.webp", real: [6000, 4000], width: 6000, height: 4000 };
    const between = Array.from({ length: 60 }, (_, i): Item => ({ name: `talk${i}.wav`, real: "av", mediaType: "sound" }));
    expect((await publish(flowsFor(libraryOf(plate, ...between, plate)), "web")).pyramids).toEqual({ "plate.webp": "6000x4000" });
    expect(h.encodeCalls).toBe(1);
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
