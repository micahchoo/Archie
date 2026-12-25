// Runs scripts/perf/ingestbench.ts (INGEST as the caller drives it) in real Chromium.
//
// Same harness shape as run.mjs — see its header for why vite + Chromium and why the pageerror race
// matters. Different page (ingest.html).
//
// Run:  node scripts/perf/ingestrun.mjs        (add HEADED=1 to watch it)
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import path from "node:path";
import { launchBrowser } from "../lib/driver.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");

const req = createRequire(path.join(REPO, "apps/studio/package.json"));
const { createServer } = await import(pathToFileURL(req.resolve("vite")).href);

const server = await createServer({
  root: HERE,
  configFile: false,
  logLevel: "warn",
  // ingestbench reaches bake.ts, which imports `@render/core` BY BARE NAME. Under a bare server that
  // barrel's isomorphic-dompurify interop throws at module-EVALUATION time, where the bench cannot
  // catch it, so the bare specifier is shimmed to the same geometry-only module bench.ts uses (see
  // its header). worker-smoke.mjs is what covers the real graph.
  resolve: { alias: { "@render/core": path.join(HERE, "render-core-shim.ts") } },
  server: { port: 5388, strictPort: true, fs: { allow: [REPO] } },
});
await server.listen();
console.log("• bench server http://localhost:5388/ingest.html");

const browser = await launchBrowser({ headless: !process.env.HEADED });
const page = await browser.newPage();
page.on("console", (m) => console.log(`  [${m.type()}] ${m.text()}`));

let onPageError;
const failed = new Promise((_, reject) => { onPageError = reject; });
page.on("pageerror", (e) => { console.log(`  [pageerror] ${e.message}`); onPageError(e); });

await page.goto("http://localhost:5388/ingest.html", { waitUntil: "load" });
console.log("• running…\n");

let results;
try {
  results = await Promise.race([
    page.waitForFunction(() => window.__BENCH__, null, { timeout: 600_000 }).then((h) => h.jsonValue()),
    failed,
  ]);
} finally {
  await browser.close().catch(() => {});
  await server.close().catch(() => {});
}

console.log("\n--- JSON ---");
console.log(JSON.stringify(results, null, 2));
process.exit(results?.error ? 1 : 0);
