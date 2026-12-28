// Worker-backed ingest bake (Archie perf 2026-07-24) — same API as bake.ts, off the main thread.
//
// WHY: bake.ts builds its canvas with document.createElement, so every imported image pins the UI
// thread. Measured 2026-07-24: 277 ms master + 60 ms thumbnail = ~336 ms per image, and a 70-object
// folder import runs that ~70 times => ~23.5 s of a frozen app. An import sends two photos at a time
// (`addInTurn` in ingest-flows.ts), and a publish sends all of them; `inTurn` below keeps the line.
//
// CONTRACT: these are drop-in async equivalents of bake.ts's functions and MUST stay behaviourally
// identical — same dimension seam (fitWithin/exceedsCap, imported by the worker from the same core
// module), same "thumbnail returns null when the master is already small" rule, same "a failed
// thumbnail is undefined, never an error" rule, same "downscale returns the untouched bytes when under
// the cap" rule. If a rule changes in bake.ts, change it in bake-worker.ts too; the two are a pair.
//
// FALLBACK: where Worker/OffscreenCanvas are unavailable (jsdom test runs, exotic webviews) every
// function delegates to the DOM implementation in bake.ts, so callers need no capability checks.
import { bakeDisplayMaster, bakeThumbnail, downscaleIfNeeded, type BakedMaster, type BakeOptions } from "./bake.js";

/** Long-lived pool: ingest imports images in batches, so paying worker startup once per session beats
 *  paying it per image. Sized modestly — each in-flight bake holds a decoded bitmap plus its canvas. */
const POOL_MAX = 6;

interface Pending { worker: Worker; resolve: (v: any) => void; reject: (e: Error) => void }

let pool: Worker[] | null = null;
/** Set once a worker reports `error`. bake-worker.ts catches its own bake failures and posts them, so
 *  this event means the script itself is broken; retrying would fail again for every image. */
let poolBroken = false;
let seq = 0;
const pending = new Map<number, Pending>();

export function bakeWorkersAvailable(): boolean {
  return typeof Worker !== "undefined" && typeof OffscreenCanvas !== "undefined";
}

/** Count of bakes that silently fell back to the DOM implementation. The fallback is deliberate (a
 *  worker failure must never fail an import) but it is INVISIBLE — without this counter a wholly broken
 *  worker path looks like a working one that is merely slow, and a benchmark would report DOM timings
 *  under a worker label. Non-zero in production means the pool is degraded; assert zero in perf runs. */
let fallbacks = 0;
export const bakeFallbackCount = (): number => fallbacks;

/** The pool width this machine will use. Exported so a READOUT (About this app's diagnostics)
 *  reports the number the pool actually builds, rather than re-deriving it from a copied POOL_MAX —
 *  a duplicated ceiling is a readout that silently starts lying the day the ceiling moves. */
export function bakePoolSize(): number {
  return Math.max(1, Math.min(POOL_MAX, navigator.hardwareConcurrency || 4));
}

/** Stop the pool and reject every waiting bake, so each caller takes its DOM fallback. */
function abandonPool(error: Error): void {
  if (poolBroken) return;
  poolBroken = true;
  console.warn("bake: worker pool failed, baking on the main thread", error);
  for (const wk of pool ?? []) wk.terminate();
  pool = null;
  const waiting = [...pending.values()];
  pending.clear();
  for (const p of waiting) p.reject(error);
}

function ensurePool(): Worker[] | null {
  if (poolBroken || !bakeWorkersAvailable()) return null;
  if (pool) return pool;
  try {
    const size = bakePoolSize();
    pool = Array.from({ length: size }, () => {
      const wk = new Worker(new URL("./bake-worker.ts", import.meta.url), { type: "module" });
      wk.onmessage = (e: MessageEvent) => {
        const p = pending.get(e.data?.id);
        if (!p) return;
        pending.delete(e.data.id);
        if (e.data.kind === "error") p.reject(new Error(e.data.message));
        else p.resolve(e.data);
      };
      wk.onerror = (e) => abandonPool(new Error(`bake worker failed: ${e.message}`));
      // An answer that cannot be read names no job, so the job it was for would wait forever.
      wk.onmessageerror = () => abandonPool(new Error("bake worker sent an answer that could not be read"));
      return wk;
    });
    return pool;
  } catch {
    pool = null;
    return null;
  }
}

function call<T>(msg: Record<string, unknown>): Promise<T> {
  const workers = ensurePool()!;
  const id = ++seq;
  const busy = new Set([...pending.values()].map((p) => p.worker));
  const wk = workers.find((w) => !busy.has(w)) ?? workers[0]!; // `inTurn` leaves one free
  return new Promise<T>((resolve, reject) => {
    wk.postMessage({ ...msg, id }); // first: when it throws, no answer will come
    pending.set(id, { worker: wk, resolve, reject });
  });
}

let running = 0;
const line: (() => void)[] = [];
/** One photo per worker at a time, for all three functions below. A publish asks for every photo at once,
 *  and each one in progress holds about 65 MB, so a few hundred ran the page out of memory.
 *  The page fallback runs inside the job, because after a broken pool every waiting photo takes it.
 *  Same repair as `withPoolGate` in dzi-slice-pool.ts. There is no timer: a slow computer is not a broken one. */
async function inTurn<T>(job: () => Promise<T>): Promise<T> {
  if (running >= bakePoolSize()) await new Promise<void>((go) => line.push(go));
  else running++;
  try {
    return await job();
  } finally {
    const next = line.shift();
    if (next) next(); // it takes this place, so the count stays
    else running--;
  }
}

/** Worker-backed {@link bakeDisplayMaster}. Falls back to the DOM implementation off-browser. */
export const bakeDisplayMasterAsync = (file: Blob, opts: BakeOptions = {}): Promise<BakedMaster> => inTurn(async () => {
  const { maxDim = 0, mime = "image/png", quality = 0.92, thumbDim } = opts;
  if (!ensurePool()) { fallbacks++; return bakeDisplayMaster(file, opts); }
  try {
    const r = await call<BakedMaster>({ kind: "master", file, maxDim, mime, quality, thumbDim });
    if (!r.blob) throw new Error("bake-worker produced no display master");
    return { blob: r.blob, width: r.width, height: r.height, thumb: r.thumb };
  } catch {
    fallbacks++;
    return bakeDisplayMaster(file, opts); // a worker failure must never fail an import
  }
});

/** Worker-backed {@link bakeThumbnail}. Returns null when the master is already within `dim`. */
export const bakeThumbnailAsync = (master: Blob, dim: number, mime: string, quality = 0.8): Promise<Blob | null> => inTurn(async () => {
  if (!ensurePool()) { fallbacks++; return bakeThumbnail(master, dim, mime, quality); }
  try {
    const r = await call<{ blob: Blob | null }>({ kind: "thumb", master, dim, mime, quality });
    return r.blob;
  } catch {
    fallbacks++;
    return bakeThumbnail(master, dim, mime, quality);
  }
});

/** Worker-backed {@link downscaleIfNeeded}. Returns the untouched bytes when already under the cap. */
export const downscaleIfNeededAsync = (file: Blob, maxDim: number, mime: string, thumbDim?: number): Promise<BakedMaster> => inTurn(async () => {
  if (!ensurePool()) { fallbacks++; return downscaleIfNeeded(file, maxDim, mime, thumbDim); }
  try {
    const r = await call<BakedMaster>({ kind: "downscale", file, maxDim, mime, thumbDim });
    if (!r.blob) throw new Error("bake-worker produced no downscaled master");
    return { blob: r.blob, width: r.width, height: r.height, thumb: r.thumb };
  } catch {
    fallbacks++;
    return downscaleIfNeeded(file, maxDim, mime, thumbDim);
  }
});
