// Build the 1,000-master acceptance corpus (Archie-c74e step 1). See corpus.ts for WHY the masters
// are derived from six real digitization masters rather than synthesised.
//
// Run:  node scripts/accept/gen-corpus.mjs [--n 1000] [--out /mnt/.../corpus] [--q 0.92]
//
// The six source masters come from scripts/lib/masters.mjs, shared with `scripts/perf/webptierrun.mjs`,
// so the two runs cannot disagree about what a "parchment folio" is.
import fs from "node:fs";
import path from "node:path";
import { arg } from "../lib/args.mjs";
import { CACHE, ensureMasters } from "../lib/masters.mjs";
import { startSink, walkTree } from "./sink.mjs";
import { runPage } from "./harness.mjs";

const N = Number(arg("n", "1000"));
const OUT = path.resolve(arg("out", "/mnt/Ghar/archie-accept-c74e/corpus"));
const QUALITY = arg("q", "0.92");
const VITE_PORT = Number(arg("vite-port", "5411"));
const SINK_PORT = Number(arg("sink-port", "5413"));

await ensureMasters();

fs.mkdirSync(OUT, { recursive: true });
const sink = await startSink(OUT, SINK_PORT);
console.log(`• sink → ${OUT} (127.0.0.1:${SINK_PORT})`);

const masterBase = `http://localhost:${VITE_PORT}/@fs${CACHE}`;
console.log(`• building ${N} masters…\n`);
const { results } = await runPage({
  pageUrlPath: `/corpus.html?n=${N}&q=${QUALITY}`
    + `&sink=${encodeURIComponent(`http://127.0.0.1:${SINK_PORT}`)}`
    + `&masters=${encodeURIComponent(masterBase)}`,
  port: VITE_PORT,
  allow: [CACHE],
});

// MEASURE THE ARTIFACT, not the page's own tally — the two are independent claims.
const onDisk = await walkTree(OUT);
await sink.stop();
const summary = { ...results, onDisk, sinkStats: sink.stats, outDir: OUT };
fs.writeFileSync(path.join(path.dirname(OUT), "corpus-summary.json"), JSON.stringify(summary, null, 2));
console.log("\n--- corpus ---");
console.log(JSON.stringify(summary, null, 2));
process.exit(results?.error ? 1 : 0);
