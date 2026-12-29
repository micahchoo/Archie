// Bounded-concurrency map (SCALE-GALLERY): run `fn` over `items` with at most `limit` promises in
// flight, resolving to results in INPUT order. A single unbounded `Promise.all` over a large library
// floods the backend — hundreds of concurrent fs handles on FSA/OPFS, or the GH Contents-API secondary
// rate limit (see BLOB_CONCURRENCY in publish/ghpages.ts).
// The publish engine (publish/site.ts, iiif/image-index.ts, publish/working.ts) shares this one scheduler.

/** The publish/read fan-out width. Chosen in the ~6–8 band: enough to hide per-exhibit await latency
 *  across a 100-exhibit library, low enough to cap concurrent fs handles. NOTE the effective ceiling is
 *  MULTIPLIED where pools nest: publish/site.ts runs the inner history/readings `mapLimit` (6) INSIDE the
 *  outer per-exhibit pool (6) → ≈36 concurrent fs ops. Bumping this constant scales that product, not a
 *  single lane. Media files, and the cuts of large pictures, stand in one line each for all exhibits (`inLine`). */
export const PUBLISH_CONCURRENCY = 6;

/**
 * Map `items` through `fn` with at most `limit` concurrent invocations, preserving input order in the
 * result (`out[i]` is always `fn(items[i], i)`, regardless of completion order).
 *
 * FAILURE SEMANTICS (bail-fast, verified by the concurrency.test.ts regression): the FIRST rejection is
 * re-thrown to the caller, and once any item has failed the pool stops pulling UNSTARTED items. Items
 * already IN FLIGHT at the moment of failure still run to completion — and because the rejection reaches
 * the caller as soon as the first worker throws, up to `limit - 1` of them may land writes SHORTLY AFTER
 * the caller observes the failure. This is cooperative bail, NOT cancellation; `fn` is never aborted
 * mid-await, there is no AbortSignal. So bail-fast bounds the residue to the in-flight pool width (vs the
 * whole remaining library pre-fix) but does not eliminate it — a retry loop that must not interleave with
 * residual writes (the torn-write the render-core-data-integrity rule guards) needs its own settling
 * discipline, e.g. a brief delay or a generation check, not just `await` on this call.
 */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async (): Promise<void> => {
    // Stop pulling new items the instant a sibling has failed — in-flight awaits finish naturally.
    while (next < items.length && !failed) {
      const i = next++;
      try {
        out[i] = await fn(items[i]!, i);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * A line for jobs that come from different places, where `mapLimit` cannot count them together: at most `limit` run at
 * one time, in the order in which they came. After one has failed, no job that still waits starts: each of them fails
 * with the same error. So nothing can wait for ever, and a write that failed does not go on behind the caller.
 */
export function inLine(limit: number): <T>(job: () => Promise<T>) => Promise<T> {
  let running = 0;
  let failure: { error: unknown } | undefined;
  const waiting: (() => void)[] = [];
  return async (job) => {
    if (running >= limit) await new Promise<void>((go) => waiting.push(go));
    else running++;
    try {
      if (failure) throw failure.error;
      return await job();
    } catch (error) {
      failure ??= { error };
      throw error;
    } finally {
      const next = waiting.shift();
      if (next) next(); // it takes this place, so the count stays
      else running--;
    }
  };
}
