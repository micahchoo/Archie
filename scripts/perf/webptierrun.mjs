// Runs scripts/perf/webptierbench.ts (Archie-7280 — pin the web tier's maxDim + quality) in real
// Chromium.
//
// The corpus is SIX real digitization masters, listed in scripts/lib/masters.mjs, downloaded on first
// run into /tmp/archie-masters and served through vite's /@fs/ escape hatch.
//
// Run:  node scripts/perf/webptierrun.mjs        (add HEADED=1 to watch it)
import fs from "node:fs";
import path from "node:path";
import { CACHE, ensureMasters } from "../lib/masters.mjs";
import { runBench } from "./bench-page.mjs";

await ensureMasters();

const results = await runBench({
  page: "webptier.html",
  port: 5398,
  allow: [CACHE],
  timeout: 900_000,
  banner: "running… (6 masters x 3 dims x 4 qualities, plus SSIM — a couple of minutes)",
});

fs.writeFileSync(path.join(CACHE, "webptier-results.json"), JSON.stringify(results, null, 2));
console.log(`\n• raw results → ${path.join(CACHE, "webptier-results.json")}`);
process.exit(results?.error ? 1 : 0);
