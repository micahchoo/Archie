// Serves one bench page from scripts/perf with a bare vite server, opens it in real Chromium and
// returns what the page leaves in `window.__BENCH__`. run.mjs's header says why vite and Chromium.
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import path from "node:path";
import { launchBrowser } from "../lib/driver.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, "..", "..");

/** Bare `@render/core` is narrowed to the shim (render-core-shim.ts says why). The `/worker` key must
 *  come first: a string alias also matches subpaths, and a wrong match kills the workers, which fall
 *  back to inline silently. worker-smoke.mjs covers the real graph. */
export const RENDER_CORE_ALIAS = {
  "@render/core/worker": path.join(REPO, "packages/render-core/src/worker.ts"),
  "@render/core": path.join(HERE, "render-core-shim.ts"),
};

/** `afterResult(page)` runs once the results are in, before the browser closes. HEADED=1 shows it. */
export async function runBench({ page: file, port, alias = {}, allow = [], timeout = 600_000, banner = "running…", afterResult }) {
  // pnpm doesn't hoist and vite is not a root dep — resolve it from the app that owns it.
  const req = createRequire(path.join(REPO, "apps/studio/package.json"));
  const { createServer } = await import(pathToFileURL(req.resolve("vite")).href);
  const server = await createServer({
    root: HERE,
    configFile: false,
    logLevel: "warn",
    resolve: { alias },
    server: { port, strictPort: true, fs: { allow: [REPO, ...allow] } },
  });

  let browser;
  try {
    await server.listen();
    const url = `http://localhost:${port}/${file}`;
    console.log(`• bench server ${url}`);

    browser = await launchBrowser({ headless: !process.env.HEADED });
    const page = await browser.newPage();
    page.on("console", (m) => console.log(`  [${m.type()}] ${m.text()}`));

    // A module-EVALUATION error (bad import) can't be caught by the bench's own try/catch — the module
    // never runs — so __BENCH__ is never set and a bare waitForFunction would poll until timeout with
    // no output. Race the wait against the first pageerror so that failure surfaces in seconds.
    let onPageError;
    const failed = new Promise((_, reject) => { onPageError = reject; });
    failed.catch(() => {}); // it can reject before the race below attaches
    page.on("pageerror", (e) => { console.log(`  [pageerror] ${e.message}`); onPageError(e); });

    await page.goto(url, { waitUntil: "load" });
    console.log(`• ${banner}\n`);

    const results = await Promise.race([
      page.waitForFunction(() => window.__BENCH__, null, { timeout }).then((h) => h.jsonValue()),
      failed,
    ]);
    await afterResult?.(page);
    return results;
  } finally {
    await browser?.close().catch(() => {});
    await server.close().catch(() => {});
  }
}
