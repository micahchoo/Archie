// Runs scripts/perf/ingestbench.ts (INGEST as the caller drives it) in real Chromium.
//
// Run:  node scripts/perf/ingestrun.mjs        (add HEADED=1 to watch it)
import { RENDER_CORE_ALIAS, runBench } from "./bench-page.mjs";

const results = await runBench({ page: "ingest.html", port: 5388, alias: RENDER_CORE_ALIAS });

console.log("\n--- JSON ---");
console.log(JSON.stringify(results, null, 2));
process.exit(results?.error ? 1 : 0);
