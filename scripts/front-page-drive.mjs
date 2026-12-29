// Drives the BUILT front page: it fetches the start of Studio while the person reads, and never in the way of the page itself.
//
// Run:  node scripts/front-page-drive.mjs      (expects gh-pages-dist; run `bash scripts/build-gh-pages.sh` first)
//       SITE=<folder> for another copy of the site.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { launchBrowser, sleep } from "./lib/driver.mjs";

const BASE = "/Archie/"; // the path that build-gh-pages.sh gives the site
const SITE = process.env.SITE ?? fileURLToPath(new URL("../gh-pages-dist/", import.meta.url));
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".jpg": "image/jpeg", ".woff2": "font/woff2" };

// As GitHub Pages answers: packed, with a tag, and good for ten minutes. A browser keeps no answer without that.
let asked = []; // { file, at, sent, done } of each request, in order
let answer = () => 200;
let slow = () => 0; // how long the body of a file takes, in ms
const server = createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  const file = url.startsWith(BASE) ? url.slice(BASE.length) : url;
  const entry = { file, at: Date.now(), sent: 0, done: 0 };
  asked.push(entry);
  const name = file === "" || file.endsWith("/") ? `${file}index.html` : file;
  const raw = answer(file) === 200 ? await readFile(path.join(SITE, name)).catch(() => null) : null;
  if (!raw) return res.writeHead(answer(file) === 200 ? 404 : answer(file)).end();
  const packed = /\.(html|js|css|json|svg)$/.test(name);
  const body = packed ? gzipSync(raw) : raw;
  res.writeHead(200, { "content-type": MIME[path.extname(name)] ?? "application/octet-stream", "content-length": body.length, "cache-control": "max-age=600", etag: `"${body.length}"`, vary: "Accept-Encoding", ...(packed ? { "content-encoding": "gzip" } : {}) });
  const steps = Math.max(1, Math.ceil(slow(file) / 50)), size = Math.ceil(body.length / steps);
  for (let i = 0; i < body.length && !res.destroyed; i += size) {
    res.write(body.subarray(i, i + size));
    entry.sent += Math.min(size, body.length - i);
    if (entry.sent === body.length) entry.done = Date.now(); // with the last byte: the browser acts on it at once
    else await sleep(50);
  }
  res.end();
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const front = `http://127.0.0.1:${server.address().port}${BASE}`;

const studioPage = await readFile(path.join(SITE, "studio/index.html"), "utf8");
const START = ["studio/", ...[...studioPage.replace(/<!--[\s\S]*?-->/g, "").matchAll(/<(?:script|link rel="stylesheet")[^>]*? (?:src|href)="\/Archie\/([^"]+)"/g)].map((m) => m[1])].sort();
const MAIN = START.find((f) => /^studio\/assets\/index-.*\.js$/.test(f));
assert.ok(MAIN, `studio/index.html names no main script: ${START.join(", ")}`);

const ofStudio = () => asked.filter((r) => r.file.startsWith("studio/"));
const names = (list) => list.map((r) => r.file).sort();
const twice = () => names(ofStudio()).filter((f, i, all) => all.indexOf(f) !== i);
async function until(what, ready, ms = 20_000) {
  for (const end = Date.now() + ms; !ready();) {
    assert.ok(Date.now() < end, `${what}: not in ${ms} ms. Asked: ${names(asked).join(", ")}`);
    await sleep(20);
  }
}
const fetched = () => until("the start of Studio was fetched", () => START.every((f) => ofStudio().some((r) => r.file === f && r.done)));

const browser = await launchBrowser();
async function open(prepare = async () => {}) {
  asked = [];
  const context = await browser.newContext();
  const page = await context.newPage();
  await prepare(page);
  await page.goto(front);
  return { page, close: () => context.close() };
}
const press = (page) => page.getByRole("link", { name: "Make an exhibit" }).click({ noWaitAfter: true });
const studioOpens = (page) => page.getByRole("button", { name: /New exhibit/ }).first().waitFor({ timeout: 30_000 });

try {
  {
    slow = (file) => (file === "rosettes.jpg" ? 1500 : 0);
    const { page, close } = await open();
    const picture = asked.find((r) => r.file === "rosettes.jpg");
    await fetched();
    assert.ok(picture.done, "the page's picture never arrived, so there is nothing to compare with");
    const first = Math.min(...ofStudio().map((r) => r.at));
    assert.ok(first - picture.done >= 1900, `the start of Studio was asked for ${first - picture.done} ms after the page's picture, not 2 s`);
    assert.deepEqual(names(ofStudio()), START, "each first file of Studio is fetched, once, and nothing more");
    console.log(`PASS  the page comes first — ${START.length} files, ${Math.round(ofStudio().reduce((n, r) => n + r.sent, 0) / 1024)} KB, ${first - picture.done} ms after its last file`);
    slow = () => 0;
    await press(page);
    await studioOpens(page);
    assert.deepEqual(twice(), [], "a file was asked for again after the press");
    console.log("PASS  a press after the fetch opens Studio, and no file is asked for twice");
    await close();
  }
  {
    slow = (file) => (file === MAIN ? 1500 : 0);
    const { page, close } = await open();
    await until("the main script is on its way", () => ofStudio().some((r) => r.file === MAIN && r.sent > 0));
    await sleep(500);
    assert.equal(asked.find((r) => r.file === MAIN).done, 0, "the main script had arrived before the press");
    await press(page);
    await studioOpens(page);
    console.log("PASS  a press during the fetch opens Studio");
    slow = () => 0;
    await close();
  }
  for (const status of [404, 503]) {
    answer = (file) => (file.startsWith("studio/") ? status : 200);
    const { page, close } = await open();
    await until("the start of Studio was asked for", () => START.every((f) => ofStudio().some((r) => r.file === f)));
    answer = () => 200;
    await press(page);
    await studioOpens(page);
    console.log(`PASS  Studio opens after its files were refused with ${status}`);
    await close();
  }
  {
    const { page, close } = await open((p) => p.addInitScript(() => Object.defineProperty(Object.getPrototypeOf(navigator.connection), "saveData", { get: () => true })));
    assert.equal(await page.evaluate(() => navigator.connection.saveData), true, "the browser does not say that it saves data");
    await sleep(4000);
    assert.deepEqual(names(ofStudio()), [], "a browser that saves data fetched the start of Studio");
    console.log("PASS  nothing is fetched for a browser that saves data");
    await close();
  }
} finally {
  await browser.close();
  server.close();
}
