// Drives the BUILT Studio with one of its script files gone, as after a deploy that replaced them.
//
// Not a spec in apps/studio/e2e: Vite raises `vite:preloadError` only in built output, and that suite
// drives the dev server.
//
// Run:  node scripts/missing-part-drive.mjs      (expects apps/studio/dist; run `pnpm build` first)
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { launchBrowser } from "./lib/driver.mjs";

// Match the base baked into this build (e.g. STUDIO_BASE=/Archie/studio/ after build-gh-pages.sh).
const BASE = process.env.STUDIO_BASE ?? "/studio/";
const DIST = fileURLToPath(new URL("../apps/studio/dist/", import.meta.url));
const MIME = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".json": "application/json", ".svg": "image/svg+xml" };
let publishGone = false;
let editorGone = false;
let readerGone = false;
let notesGone = false;
/** True for a file that is lost at this request. An answer, not a broken connection: a browser repeats some of those itself. */
let lost = () => false;
let blocked = 0;
const server = createServer(async (req, res) => {
  const url = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (!url.startsWith(BASE)) return res.writeHead(404).end();
  const rel = url.slice(BASE.length) || "index.html";
  if (lost(rel)) return res.writeHead(503).end();
  const isPublish = /^assets\/(Publish|publish-flows)[.-].*\.js$/.test(rel);
  if (publishGone && isPublish) blocked += 1;
  const isEditor = /^assets\/editor-parts[.-].*\.js$/.test(rel);
  const isNotes = /^assets\/example-notes[.-].*\.js$/.test(rel);
  const isReader = /^reader-[^/]+\//.test(rel);
  const body = (readerGone && isReader) || (publishGone && isPublish) || (editorGone && isEditor) || (notesGone && isNotes) ? null : await readFile(path.join(DIST, rel)).catch(() => null);
  if (!body) return res.writeHead(404).end();
  res.writeHead(200, { "content-type": MIME[path.extname(rel)] ?? "application/octet-stream" }).end(body);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const studio = `http://127.0.0.1:${server.address().port}${BASE}`;

const browser = await launchBrowser();
const context = await browser.newContext();
await context.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Drive"));
const page = await context.newPage();
page.setDefaultTimeout(30_000);

const alert = (text) => page.getByRole("alert").filter({ hasText: text });
const reload = page.getByRole("alert").getByRole("button", { name: "Reload" });
const title = page.getByRole("textbox", { name: "Item name" });
/** True until the page is replaced, so it tells a reload from a page that stayed. */
const markPage = () => page.evaluate(() => { window.__samePage = true; });
const samePage = () => page.evaluate(() => window.__samePage === true);

try {
  // An example cannot be published, so keep a copy and edit that.
  await page.goto(`${studio}#/voynich-rosettes/o/ex-voynich.o9`);
  await page.getByRole("button", { name: "Keep a copy", exact: true }).click();
  await page.waitForURL(/voynich-rosettes-copy/);
  await page.goto(`${studio}#/voynich-rosettes-copy/o/ex-voynich.o9`);
  await title.waitFor();
  assert.equal(await page.getByRole("alert").count(), 0, "a healthy page shows no notice");

  publishGone = true;
  await page.getByRole("button", { name: "Publish library", exact: true }).click();
  await alert("Part of Archie didn't load. Reload to continue.").waitFor();
  assert.ok(blocked > 0, "the Publish files were never requested");
  console.log("  [PASS] a missing part shows the notice");

  await markPage();
  await context.setOffline(true);
  await reload.focus();
  await page.keyboard.press("Enter");
  await alert("Archie can't be reached").waitFor();
  assert.ok(await samePage(), "an offline reload lost the page");
  await context.setOffline(false);
  console.log("  [PASS] offline, Reload keeps the page and says why");

  // The save that fails here is the note's alone, and a failed note save does not reject.
  await page.evaluate(() => {
    const write = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (options) {
      return this.name.startsWith("library") ? write.call(this, options) : Promise.reject(new Error("disk full"));
    };
    window.__restoreWrites = () => { FileSystemFileHandle.prototype.createWritable = write; };
  });
  await title.fill("Renamed just before the reload");
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("Written just before the reload");
  await reload.click();
  await alert("Archie didn't reload. Your last changes are not stored yet.").waitFor();
  await alert("couldn't be stored").waitFor(); // the save problem says why
  assert.ok(await samePage(), "the page reloaded over an edit that was not stored");
  await page.evaluate(() => window.__restoreWrites());
  console.log("  [PASS] a failed save keeps the page and says why");

  publishGone = false;
  await Promise.all([page.waitForEvent("load"), reload.click()]);
  await title.waitFor();
  assert.equal(await samePage(), false);
  assert.equal(await title.inputValue(), "Renamed just before the reload");
  await page.getByRole("list", { name: "Notes on this item" }).getByText("Written just before the reload").waitFor();
  await page.getByRole("button", { name: "Publish library", exact: true }).click();
  await page.getByRole("dialog", { name: "Publish" }).waitFor();
  console.log("  [PASS] Reload keeps the edits, returns to the same place, and Publish opens");

  // The reader's files are data to Studio, so Vite raises nothing for them. A site must not go out without them.
  await page.evaluate(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true }); });
  const inFolder = () => page.evaluate(async () => {
    const names = [];
    for await (const name of (await (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true })).keys()) names.push(name);
    return names;
  });
  const dialog = page.getByRole("dialog", { name: "Publish" });
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  readerGone = true;
  await page.getByRole("button", { name: "Export…", exact: true }).click();
  await page.getByRole("button", { name: /a folder with the reader built in/i }).click();
  await page.getByText("Nothing was published or saved, because part of Archie didn't load.").waitFor();
  assert.deepEqual(await inFolder(), []);
  await page.keyboard.press("Escape");
  readerGone = false;
  await Promise.all([page.waitForEvent("load"), reload.click()]);
  await title.waitFor();
  assert.equal(await title.inputValue(), "Renamed just before the reload");
  await page.evaluate(() => { window.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true }); });
  await page.getByRole("button", { name: "Export…", exact: true }).click();
  await page.getByRole("button", { name: /a folder with the reader built in/i }).click();
  await page.getByRole("heading", { name: /Your site is in/ }).waitFor();
  assert.ok((await inFolder()).includes("_viewer"));
  console.log("  [PASS] without the reader's files nothing is written, and after Reload the site has them");

  // What the first page leaves out is fetched once it is idle, before anything asks for it.
  const fresh = await (await browser.newContext()).newPage();
  const ahead = ["editor-parts", "library-tree", "example-notes"].map((name) => fresh.waitForResponse((r) => r.url().includes(`/assets/${name}-`) && r.ok()));
  await fresh.goto(studio);
  await Promise.all(ahead);
  console.log("  [PASS] the library page fetches the editor, the library reader and the notes of the examples ahead");

  editorGone = true;
  const bare = await (await browser.newContext()).newPage();
  await bare.goto(`${studio}#/voynich-rosettes/o/ex-voynich.o9`);
  await bare.getByRole("alert").filter({ hasText: "Part of Archie didn't load. Reload to continue." }).waitFor();
  await bare.getByLabel("This item and its notes").getByText("This part of Archie didn't load. Reload to try again.").waitFor();
  console.log("  [PASS] without the editor's part, the item opens and says that a part did not load");
  editorGone = false;

  // An example without its notes would look as if it had none, and a copy of it would have none for good.
  notesGone = true;
  const empty = await (await browser.newContext()).newPage();
  for (const start of [`${studio}#/voynich-rosettes`, studio]) {
    await empty.goto("about:blank");
    await empty.goto(start);
    if (start === studio) await empty.locator('[data-exhibit="voynich-rosettes"]').first().click();
    await empty.getByRole("alert").filter({ hasText: "Part of Archie didn't load. Reload to continue." }).waitFor();
    await empty.getByRole("button", { name: /New exhibit/ }).waitFor();
    assert.equal(await empty.getByRole("button", { name: "Keep a copy", exact: true }).count(), 0, "an example opened without its notes");
  }
  console.log("  [PASS] without the notes of the examples, an example does not open and the page says why");
  notesGone = false;

  // A page that closed in the middle of a move or a turn left a library that is half at another place.
  for (const [act, file, record, part] of [["move", "moving.json", '{"moves":[', "move-content"], ["turn", "turning.json", "[]", "turn-picture"]]) {
    const half = await (await browser.newContext()).newPage();
    const inLibrary = (name, text) => half.evaluate(async ([name, text]) => {
      const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project");
      if (text === null) return project.getFileHandle(name).then(() => true, () => false);
      const out = await (await project.getFileHandle(name, { create: true })).createWritable();
      await out.write(text);
      await out.close();
    }, [name, text]);
    const newExhibit = half.getByRole("button", { name: /New exhibit/ });
    await half.goto(studio);
    await newExhibit.waitFor();
    for (let i = 0; i < 100 && !(await inLibrary("library.json", null)); i++) await half.waitForTimeout(100);
    await inLibrary(file, record);
    lost = (rel) => rel.startsWith(`assets/${part}-`) && rel.endsWith(".js");
    await half.reload();
    const refusal = half.getByRole("alert").filter({ hasText: "your library was not opened. Nothing is lost." });
    await refusal.waitFor();
    if (process.env.SHOTS) for (const width of [1440, 390]) { await half.setViewportSize({ width, height: 844 }); await half.screenshot({ path: `${process.env.SHOTS}/half-${act}-${width}.png` }); }
    assert.equal(await newExhibit.count(), 0, `the library opened in the middle of a ${act}`);
    assert.ok(await inLibrary(file, null), `the record of the ${act} is gone`);
    lost = () => false;
    await refusal.getByRole("button", { name: "Reload" }).focus();
    await half.keyboard.press("Enter");
    await newExhibit.waitFor();
    for (let i = 0; i < 100 && await inLibrary(file, null); i++) await half.waitForTimeout(100);
    assert.equal(await inLibrary(file, null), false, `the ${act} did not end after the reload`);
    await half.context().close();
    console.log(`  [PASS] without the part that ends a stopped ${act}, the library stays closed; Reload tries again and ends it`);
  }

  // The look of the first page is one stylesheet, which index.html names; the dev server has no such file.
  const home = await readFile(path.join(DIST, "index.html"), "utf8");
  const main = /assets\/index-[^"]+\.css/.exec(home)[0];
  const look = (page) => page.getByRole("button", { name: /New exhibit/ }).evaluate((button) => { const s = getComputedStyle(button); return [s.borderRadius, s.backgroundColor, s.padding].join(); });
  const open = async (page) => { await page.goto(studio); await page.getByRole("button", { name: /New exhibit/ }).waitFor(); };
  const whole = await (await browser.newContext()).newPage();
  await open(whole);
  const right = await look(whole);
  await whole.context().close();
  const times = {};
  /** Lose each stylesheet that `which` names: the first time, or for ever. Returns a new page and its count of loads. */
  const losing = async (which, forEver) => {
    for (const context of browser.contexts()) await context.close(); // an earlier page can still ask for its later parts
    for (const name of Object.keys(times)) delete times[name];
    lost = (rel) => which(rel) && (times[rel] = (times[rel] ?? 0) + 1) > 0 && (forEver || times[rel] === 1);
    const page = await (await browser.newContext()).newPage();
    let loads = 0;
    page.on("request", (request) => { if (request.isNavigationRequest()) loads += 1; });
    await open(page);
    return { page, loads: () => loads };
  };
  const once = await losing((rel) => rel === main, false);
  for (let i = 0; i < 50 && (await look(once.page)) !== right; i++) await once.page.waitForTimeout(100);
  assert.equal(await look(once.page), right, "Studio stayed without its look");
  assert.deepEqual([times[main], once.loads()], [2, 1]);
  await once.page.context().close(); // its later stylesheets would count for the next page
  console.log("  [PASS] the main stylesheet, lost once, is asked for again without a reload");

  const later = await losing((rel) => rel.endsWith(".css") && rel !== main && !rel.startsWith("fonts/"), true);
  for (let i = 0; i < 100 && !Object.keys(times).length; i++) await later.page.waitForTimeout(100);
  await later.page.waitForTimeout(3000);
  assert.ok(Object.keys(times).length > 0, "no later stylesheet was requested");
  assert.ok(Object.values(times).every((asked) => asked <= 2), JSON.stringify(times));
  assert.equal(later.loads(), 1, "a later stylesheet that is gone reloaded Studio");
  console.log("  [PASS] later stylesheets, lost for ever, do not reload Studio");
} finally {
  await browser.close();
  server.close();
}
