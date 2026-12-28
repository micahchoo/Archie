// A canvas keeps its pixels until garbage collection, about 17 MB for a photo at Web quality, and a publish
// of hundreds of photos finishes before that comes. Setting its size to 0 gives the memory back at once.
// The worker and the page have a copy each of this code, so both are run here.
import { it, expect, describe, vi, beforeEach, afterEach } from "vitest";

class FakeCanvas {
  static all: FakeCanvas[] = [];
  static failEncode = false;
  constructor(public width = 300, public height = 150) { FakeCanvas.all.push(this); }
  getContext() {
    return { drawImage: (source: { width: number }) => { if (source.width === 0) throw new Error("drew from a canvas that was already released"); } };
  }
  private encoded() { return FakeCanvas.failEncode ? null : new Blob([`${this.width}x${this.height}`]); }
  async convertToBlob(): Promise<Blob> { const b = this.encoded(); if (!b) throw new Error("Encoding of the source image has failed"); return b; }
  toBlob(done: (b: Blob | null) => void): void { const b = this.encoded(); queueMicrotask(() => done(b)); }
}
type Result = { blob: Blob | null; thumb?: Blob | null | undefined };
type Bakes = Record<"master" | "downscale" | "thumb", () => Promise<Result>>;
const photo = new Blob(["photo"]);

async function inWorker(): Promise<Bakes> {
  const scope = { onmessage: null as ((e: unknown) => Promise<void>) | null, postMessage: vi.fn() };
  vi.stubGlobal("self", scope);
  await import("./bake-worker.js");
  const run = async (msg: object): Promise<Result> => {
    await scope.onmessage!({ data: { id: 1, mime: "image/webp", quality: 0.8, ...msg } });
    const reply = scope.postMessage.mock.lastCall![0];
    if (reply.kind === "error") throw new Error(reply.message);
    return reply;
  };
  return {
    master: () => run({ kind: "master", file: photo, maxDim: 2400, thumbDim: 640 }),
    downscale: () => run({ kind: "downscale", file: photo, maxDim: 2400, thumbDim: 640 }),
    thumb: () => run({ kind: "thumb", master: photo, dim: 640 }),
  };
}
async function onPage(): Promise<Bakes> {
  vi.stubGlobal("document", { createElement: () => new FakeCanvas() });
  const bake = await import("./bake.js");
  return {
    master: () => bake.bakeDisplayMaster(photo, { maxDim: 2400, thumbDim: 640, mime: "image/webp" }),
    downscale: () => bake.downscaleIfNeeded(photo, 2400, "image/webp", 640),
    thumb: async () => ({ blob: await bake.bakeThumbnail(photo, 640, "image/webp") }),
  };
}

describe.each([["the worker", inWorker], ["the page", onPage]])("%s gives back the memory of every canvas", (_name, open) => {
  let bakes: Bakes;
  beforeEach(async () => {
    vi.resetModules();
    FakeCanvas.all = [];
    FakeCanvas.failEncode = false;
    vi.stubGlobal("OffscreenCanvas", FakeCanvas);
    vi.stubGlobal("createImageBitmap", async () => ({ width: 4000, height: 3000, close() {} }));
    bakes = await open();
  });
  afterEach(() => vi.unstubAllGlobals());
  const sizes = () => FakeCanvas.all.map((c) => [c.width, c.height]);

  it.each(["master", "downscale"] as const)("%s: after the thumbnail is made from it", async (kind) => {
    const { blob, thumb } = await bakes[kind]();
    expect([await blob!.text(), await thumb!.text()]).toEqual(["2400x1800", "640x480"]);
    expect(sizes()).toEqual([[0, 0], [0, 0]]);
  });

  it("thumbnail alone", async () => {
    expect(await (await bakes.thumb()).blob!.text()).toBe("640x480");
    expect(sizes()).toEqual([[0, 0]]);
  });

  it("also when the encode fails, which is when memory is short", async () => {
    FakeCanvas.failEncode = true;
    await expect(bakes.master()).rejects.toThrow();
    expect(sizes()).toEqual([[0, 0]]);
  });
});
