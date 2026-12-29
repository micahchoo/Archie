// Apart from bake-async.ts, so that the app can read the count without the code that draws pictures.

/** Count of bakes that silently fell back to the DOM implementation. The fallback is deliberate (a
 *  worker failure must never fail an import) but it is INVISIBLE — without this counter a wholly broken
 *  worker path looks like a working one that is merely slow, and a benchmark would report DOM timings
 *  under a worker label. Non-zero in production means the pool is degraded; assert zero in perf runs. */
let fallbacks = 0;
export const bakeFallbackCount = (): number => fallbacks;
export const countBakeFallback = (): void => { fallbacks++; };
