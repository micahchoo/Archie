// node recipes/smoke.mjs — opens every recipe page in Chromium with the committed root dist/.
//
// What the element does in detail is in apps/viewer/e2e/element*.spec.ts. This asks one question: does the page that
// someone copies from here work? The CDN's address and the sample library's address are answered with the files of this
// checkout, so a run needs no network and tests this source, not the release that the page names.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TYPES = { ".js": "text/javascript", ".json": "application/json", ".html": "text/html", ".svg": "image/svg+xml", ".png": "image/png", ".webp": "image/webp", ".woff2": "font/woff2" };
const typeOf = (path) => TYPES[extname(path)] ?? "application/octet-stream";

const server = createServer(async (req, res) => {
  const path = normalize(join(ROOT, decodeURIComponent(new URL(req.url, "http://localhost").pathname)));
  const body = path.startsWith(ROOT) ? await readFile(path).catch(() => null) : null;
  res.writeHead(body ? 200 : 404, { "content-type": typeOf(path) }).end(body ?? "");
}).listen(0);
await new Promise((ready) => server.once("listening", ready));
const HERE = `http://localhost:${server.address().port}`;

const ELSEWHERE = [
  [/^https:\/\/cdn\.jsdelivr\.net\/gh\/micahchoo\/Archie@v[\d.]+\/dist\//, "dist/"],
  [/^https:\/\/micahchoo\.github\.io\/Archie\/viewer\/published\//, "apps/viewer/public/published/"],
];

const gallery = async (page) => page.locator("archie-viewer a.card").first().waitFor();
const item = async (page) => page.locator("archie-viewer .reader").first().waitFor();
const askForFile = async (page) => page.locator("archie-viewer").getByRole("button", { name: /open a library/i }).waitFor();

const RECIPES = {
  "try.html": async (page) => {
    await gallery(page);
    await page.locator("archie-viewer a.card", { hasText: /Pages of the Voynich Manuscript/ }).click();
    await page.locator("archie-viewer button.object").first().click();
    await page.locator("archie-viewer .reader").waitFor();
  },
  "example.html": item,
  "01-github-pages.html": gallery,
  "02-self-host-zip.html": async (page) => page.locator("archie-viewer").getByRole("alert").waitFor(), // the address is a placeholder
  "03-local-drop.html": askForFile,
  "04-deep-link.html": item,
  "05-offline.html": askForFile,
  "08-multiple-on-one-page.html": async (page) => {
    for (const viewer of await page.locator("archie-viewer").all()) await viewer.locator("button.object").first().waitFor();
  },
  "09-autogrow.html": async (page) => {
    const viewer = page.frameLocator("#embed").locator("archie-viewer");
    await viewer.locator("a.card").first().waitFor();
    await page.waitForFunction(() => parseInt(document.getElementById("embed").style.height) > 320);
  },
};

const browser = await chromium.launch();
let failed = 0;
for (const [name, works] of Object.entries(RECIPES)) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await context.newPage();
  const problems = [];
  page.on("pageerror", (e) => problems.push(e.message));
  page.on("response", (r) => { if (r.status() === 404 && r.url().startsWith(HERE)) problems.push(`404 ${r.url()}`); });
  await context.route(/^https?:\/\/(?!localhost)/, async (route) => {
    const url = route.request().url().split(/[?#]/)[0];
    const at = ELSEWHERE.find(([from]) => from.test(url));
    const path = at && url.replace(at[0], at[1]);
    const body = path && await readFile(join(ROOT, path)).catch(() => null);
    if (path && !body) problems.push(`${url} is not in this checkout`);
    return body ? route.fulfill({ body, contentType: typeOf(path), headers: { "access-control-allow-origin": "*" } }) : route.abort();
  });
  try {
    await page.goto(`${HERE}/recipes/${name}`);
    page.setDefaultTimeout(20_000);
    await works(page);
  } catch (e) {
    problems.push(e.message.split("\n").slice(0, 3).join(" "));
  }
  if (problems.length) failed++;
  console.log(`${problems.length ? "FAIL" : "ok  "} ${name}${problems.map((p) => `\n       ${p}`).join("")}`);
  await context.close();
}
await browser.close();
server.close();
process.exit(failed ? 1 : 0);
