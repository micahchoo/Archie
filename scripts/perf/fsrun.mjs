// Runs scripts/perf/fsbench.ts (the publish WRITE path) in real Chromium.
//
// No @render/core alias: fsbench.ts imports the fs backends by direct path, so the
// DOMPurify-at-import-time barrel is never pulled in.
//
// Run:  node scripts/perf/fsrun.mjs        (add HEADED=1 to watch it)
import { runBench } from "./bench-page.mjs";

const results = await runBench({ page: "fs.html", port: 5397 });

console.log("\n--- JSON ---");
console.log(JSON.stringify(results, null, 2));
process.exit(results?.error ? 1 : 0);
