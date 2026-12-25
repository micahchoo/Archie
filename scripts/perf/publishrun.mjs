// Runs scripts/perf/publishbench.ts (END-TO-END publish) in real Chromium.
//
// BLINDNESS, stated where the numbers get quoted (Archie-e870): this bench never exercises the
// TIER ENGINE — no `projectLibraryForTier`/`applyTier`/`capsFor`, no WebP bake, no video transcode.
// `publishbench.ts` hands `publishLibrary` a library no tier projection ever touched, i.e. the
// ARCHIVAL-tier semantics the writer hardcodes. Its numbers describe the archival publish path
// only and MUST NOT be cited as web-tier numbers. Web-tier per-asset costs live elsewhere:
// `webptierrun.mjs` (images, measured bpp) and `scripts/probe/synthetic-video.mjs` (video, one
// real Chromium encode against the stated-bitrate model). A tier-aware end-to-end bench does not
// exist yet.
//
// Run:  node scripts/perf/publishrun.mjs        (add HEADED=1 to watch it)
import { RENDER_CORE_ALIAS, runBench } from "./bench-page.mjs";

// publishbench itself imports render-core by RELATIVE path, so the alias leaves the real publish graph
// alone and reaches only the studio slicer and its worker.
const results = await runBench({ page: "publish.html", port: 5396, alias: RENDER_CORE_ALIAS });

console.log("\n--- JSON ---");
console.log(JSON.stringify(results, null, 2));
process.exit(results?.error ? 1 : 0);
