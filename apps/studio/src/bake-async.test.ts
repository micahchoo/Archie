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
  beforeEach(() => {
    vi.resetModules();
    DeadWorker.made = 0;
    vi.stubGlobal("Worker", DeadWorker);
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("finishes every waiting bake through the DOM path instead of hanging", async () => {
    const { bakeDisplayMasterAsync, bakeFallbackCount } = await import("./bake-async.js");
    const results = await Promise.all([1, 2, 3].map(() => bakeDisplayMasterAsync(new Blob(["x"]))));
    expect(results).toEqual([domMaster, domMaster, domMaster]);
    expect(bakeFallbackCount()).toBe(3);
  }, 1000);

  it("does not start another pool for later images", async () => {
    const { bakeDisplayMasterAsync } = await import("./bake-async.js");
    await bakeDisplayMasterAsync(new Blob(["x"]));
    const made = DeadWorker.made;
    await bakeDisplayMasterAsync(new Blob(["y"]));
    expect(DeadWorker.made).toBe(made);
  }, 1000);
});
