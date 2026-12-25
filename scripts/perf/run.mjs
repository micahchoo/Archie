// Runs scripts/perf/bench.ts in real Chromium and prints the numbers.
//
// Vite (not esbuild) serves it: it transforms the TypeScript and the `new Worker(new URL(...))`
// module workers with no build step. Chromium (not Node) because the whole subject —
// OffscreenCanvas, convertToBlob, DOM canvas, workers — does not exist in Node.
//
// Run:  node scripts/perf/run.mjs        (add HEADED=1 to watch it)
import { RENDER_CORE_ALIAS, runBench } from "./bench-page.mjs";

const results = await runBench({
  page: "index.html",
  port: 5399,
  alias: RENDER_CORE_ALIAS,
  timeout: 900_000,
  banner: "running (this takes a few minutes)…",
  afterResult: async (page) => console.log(await page.textContent("#out")),
});

console.log("\n--- JSON ---");
console.log(JSON.stringify(results, null, 2));
process.exit(results?.error ? 1 : 0);
