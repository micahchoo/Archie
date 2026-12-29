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
    expect((await import("./bake-fallbacks.js")).bakeFallbackCount()).toBe(3);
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
    const { bakeDisplayMasterAsync, downscaleIfNeededAsync } = await import("./bake-async.js");
    const { bakeFallbackCount } = await import("./bake-fallbacks.js");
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

// A publish asks for every photo at once, and each one in progress holds about 65 MB. Without a line, a few
// hundred photos run the page out of memory.
describe("bake-async takes one photo per worker at a time", () => {
  type Bake = typeof import("./bake-async.js");
  type Msg = { id: number; kind: string };
  /** Workers that answer only when the test says so. */
  class HeldWorker {
    static all: HeldWorker[] = [];
    static refuse = false;
    got: Msg[] = [];
    onmessage: ((e: MessageEvent) => void) | null = null;
    onmessageerror: (() => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    terminate = vi.fn();
    constructor() { HeldWorker.all.push(this); }
    postMessage(msg: Msg): void {
      if (HeldWorker.refuse) throw new DOMException("could not be cloned", "DataCloneError");
      this.got.push(msg);
    }
    answer(reply: Record<string, unknown> = { kind: "done", blob: workerMaster }): void {
      this.onmessage?.({ data: { id: this.got.at(-1)!.id, ...reply } } as MessageEvent);
    }
  }
  const photo = new Blob(["x"], { type: "image/jpeg" });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const sent = () => HeldWorker.all.map((w) => w.got.length);
  let bake: Bake;
  let dom: { bakeDisplayMaster: ReturnType<typeof vi.fn>; bakeThumbnail: ReturnType<typeof vi.fn> };
  beforeEach(async () => {
    vi.resetModules();
    HeldWorker.all = [];
    HeldWorker.refuse = false;
    vi.stubGlobal("Worker", HeldWorker);
    vi.stubGlobal("OffscreenCanvas", class {});
    vi.stubGlobal("navigator", { hardwareConcurrency: 2 });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    bake = await import("./bake-async.js");
    dom = (await import("./bake.js")) as unknown as typeof dom;
    dom.bakeDisplayMaster.mockReset().mockResolvedValue(domMaster);
  });
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  /** Answer until all of `jobs` are done, so that a place that was never freed fails here and not by a time-out. */
  async function drain(jobs: Promise<unknown>[]): Promise<unknown[]> {
    let done = 0;
    for (const j of jobs) void j.then(() => done++, () => done++);
    const answered = new Set<number>();
    for (let turn = 0; turn < 50 && done < jobs.length; turn++) {
      for (const w of HeldWorker.all) {
        const last = w.got.at(-1);
        if (last && !answered.has(last.id)) { answered.add(last.id); w.answer(); }
      }
      await settle();
    }
    expect(done, "a job never got its turn").toBe(jobs.length);
    return Promise.all(jobs);
  }

  it("all three kinds of job wait in one line, and the worker that is free takes the next", async () => {
    const jobs = [
      bake.bakeDisplayMasterAsync(photo), bake.bakeThumbnailAsync(photo, 640, "image/webp"), bake.downscaleIfNeededAsync(photo, 6000, "image/jpeg"),
      ...Array.from({ length: 7 }, () => bake.bakeDisplayMasterAsync(photo)),
    ];
    await settle();
    expect(sent()).toEqual([1, 1]);
    HeldWorker.all[1]!.answer();
    await settle();
    expect(sent()).toEqual([1, 2]); // the first worker is still busy
    HeldWorker.all[1]!.answer();
    await settle();
    expect(sent()).toEqual([1, 3]);
    await drain(jobs);
    expect(sent()[0]! + sent()[1]!).toBe(10);

    const later = Array.from({ length: 4 }, () => bake.bakeDisplayMasterAsync(photo));
    await settle();
    expect(sent()[0]! + sent()[1]!, "the limit is still two after the line was empty").toBe(12);
    await drain(later);
    expect((await import("./bake-fallbacks.js")).bakeFallbackCount()).toBe(0);
  });

  it.each<[string, () => void]>([
    ["the worker reports a failure", () => HeldWorker.all[0]!.answer({ kind: "error", message: "could not be decoded" })],
    ["the worker's answer has no picture", () => HeldWorker.all[0]!.answer({ kind: "done" })],
    ["the worker's answer cannot be read", () => HeldWorker.all[0]!.onmessageerror?.()],
    ["the worker is lost", () => HeldWorker.all[0]!.onerror?.({ message: "gone" })],
  ])("when %s, and the page fails too, the others still get their turn", async (_name, fail) => {
    dom.bakeDisplayMaster.mockRejectedValueOnce(new Error("no canvas"));
    const jobs = Array.from({ length: 6 }, () => bake.bakeDisplayMasterAsync(photo).catch((e: Error) => e.message));
    await settle();
    fail();
    const results = await drain(jobs);
    expect(results.filter((r) => r === "no canvas")).toHaveLength(1);
  });

  it("a message that cannot be sent frees its place", async () => {
    HeldWorker.refuse = true;
    const jobs = Array.from({ length: 6 }, () => bake.bakeDisplayMasterAsync(photo));
    await settle();
    HeldWorker.refuse = false;
    expect(await drain(jobs)).toHaveLength(6);
    expect(await drain([bake.bakeDisplayMasterAsync(photo), bake.bakeDisplayMasterAsync(photo)])).toHaveLength(2);
  });

  it("when the workers break, the photos that waited do not all go to the page at once", async () => {
    let now = 0, most = 0;
    dom.bakeDisplayMaster.mockImplementation(async () => { most = Math.max(most, ++now); await settle(); now--; return domMaster; });
    const jobs = Array.from({ length: 10 }, () => bake.bakeDisplayMasterAsync(photo));
    await settle();
    HeldWorker.all[0]!.onerror?.({ message: "gone" });
    await drain(jobs);
    expect(dom.bakeDisplayMaster).toHaveBeenCalledTimes(10);
    expect(most).toBe(2);
  });
});
