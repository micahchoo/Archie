// Runs scripts/perf/tilingthresholdbench.ts (Archie-86ff — where the tiling threshold sits) in real
// Chromium.
//
// Run:  node scripts/perf/tilingthresholdrun.mjs        (add HEADED=1 to watch it)
import { RENDER_CORE_ALIAS, runBench } from "./bench-page.mjs";

const results = await runBench({
  page: "tilingthreshold.html",
  port: 5397,
  alias: RENDER_CORE_ALIAS,
  timeout: 900_000,
  banner: "running… (7 dimensions x 2 modes x 3 runs — allow a couple of minutes)",
});

console.log("\n--- JSON ---");
console.log(JSON.stringify(results, null, 2));
process.exit(results?.error ? 1 : 0);
