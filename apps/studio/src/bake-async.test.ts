import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const domMaster = { blob: new Blob(["dom"]), width: 1, height: 1 };
vi.mock("./bake.js", () => ({
  bakeDisplayMaster: vi.fn(async () => domMaster),
  bakeThumbnail: vi.fn(async () => null),
  downscaleIfNeeded: vi.fn(async () => domMaster),
}));

/** A worker whose script never loads: it accepts messages, then fires `error` and answers nothing. */
class DeadWorker {
  static made = 0;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terminate = vi.fn();
  constructor() { DeadWorker.made++; }
  postMessage(): void { setTimeout(() => this.onerror?.({ message: "failed to load", preventDefault() {} }), 0); }
}

describe("bake-async when the worker script fails to load", () => {
  // Loaded before each test: the limit of 1 s below is for a bake that hangs, not for reading the module.
  let bake: typeof import("./bake-async.js");
  beforeEach(async () => {
    vi.resetModules();
    DeadWorker.made = 0;
    vi.stubGlobal("Worker", DeadWorker);
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    bake = await import("./bake-async.js");
  });
  afterEach(() => vi.unstubAllGlobals());

  it("finishes every waiting bake through the DOM path instead of hanging", async () => {
    const results = await Promise.all([1, 2, 3].map(() => bake.bakeDisplayMasterAsync(new Blob(["x"]))));
    expect(results).toEqual([domMaster, domMaster, domMaster]);
    expect(bake.bakeFallbackCount()).toBe(3);
  }, 1000);

  it("does not start another pool for later images", async () => {
    await bake.bakeDisplayMasterAsync(new Blob(["x"]));
    const made = DeadWorker.made;
    await bake.bakeDisplayMasterAsync(new Blob(["y"]));
    expect(DeadWorker.made).toBe(made);
  }, 1000);
});

/** A worker that answers every message with a finished bake plus `extra`. */
function answeringWorker(extra: Record<string, unknown>) {
  const sent: Record<string, unknown>[] = [];
  class AnsweringWorker {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    terminate = vi.fn();
    postMessage(msg: Record<string, unknown>): void {
      sent.push(msg);
      setTimeout(() => this.onmessage?.({ data: { kind: "done", id: msg.id, blob: workerMaster, width: 9, height: 6, ...extra } } as MessageEvent), 0);
    }
  }
  vi.stubGlobal("Worker", AnsweringWorker);
  return sent;
}
const workerMaster = new Blob(["worker master"]);

describe("bake-async thumbnail with the master", () => {
  const file = new Blob(["x"], { type: "image/jpeg" });
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 1 });
  });
  afterEach(() => vi.unstubAllGlobals());

  const thumb = new Blob(["thumb"]);
  it.each([
    ["the thumbnail", { thumb }, thumb],
    ["null when the master is already small", { thumb: null }, null],
    ["undefined when the thumbnail failed", {}, undefined],
  ])("hands back %s", async (_name, reply, expected) => {
    const sent = answeringWorker(reply);
    const { bakeDisplayMasterAsync, downscaleIfNeededAsync, bakeFallbackCount } = await import("./bake-async.js");
    const upright = await bakeDisplayMasterAsync(file, { maxDim: 6000, thumbDim: 640 });
    const prepared = await downscaleIfNeededAsync(file, 6000, "image/jpeg", 640);
    expect(sent.map((m) => [m.kind, m.thumbDim])).toEqual([["master", 640], ["downscale", 640]]);
    for (const r of [upright, prepared]) {
      expect(r.blob).toBe(workerMaster); // a missing thumbnail never costs the master
      expect(r.thumb).toBe(expected);
    }
    expect(bakeFallbackCount()).toBe(0);
  });

  it("asks for no thumbnail unless the caller does, as the publish tier relies on", async () => {
    const sent = answeringWorker({});
    const { bakeDisplayMasterAsync } = await import("./bake-async.js");
    const r = await bakeDisplayMasterAsync(file, { maxDim: 2400, mime: "image/webp", quality: 0.8 });
    expect(sent).toEqual([{ kind: "master", id: 1, file, maxDim: 2400, mime: "image/webp", quality: 0.8 }]);
    expect(r).toEqual({ blob: workerMaster, width: 9, height: 6 });
  });

  it("passes the request on to the DOM path when there is no worker", async () => {
    vi.stubGlobal("Worker", undefined);
    const dom = await import("./bake.js");
    const { bakeDisplayMasterAsync, downscaleIfNeededAsync } = await import("./bake-async.js");
    await bakeDisplayMasterAsync(file, { maxDim: 6000, thumbDim: 640 });
    await downscaleIfNeededAsync(file, 6000, "image/jpeg", 640);
    expect(dom.bakeDisplayMaster).toHaveBeenLastCalledWith(file, { maxDim: 6000, thumbDim: 640 });
    expect(dom.downscaleIfNeeded).toHaveBeenLastCalledWith(file, 6000, "image/jpeg", 640);
  });
});
