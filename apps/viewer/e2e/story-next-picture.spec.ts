// While a visitor reads a section, the picture of the next one comes. A server of our own and no `page.route`: a route
// turns the browser's cache off, and a second request for the same picture is what these tests look for.
import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { MemoryFilesystem, asExhibitId, asLibraryId, asObjectId, publishLibrary, tryResolveFile, type AObject, type Library } from "@render/core";
import { PACKAGE } from "./element.js";

const svg = (fill: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="${fill}"/></svg>`).buffer as ArrayBuffer;
const photo = (id: string, name = id): AObject => ({ id: asObjectId(id), label: id, source: `/assets/${name}.svg`, thumbnail: `/assets-thumb/${name}.svg`, width: 1200, height: 800 });
const story = (slug: string, objects: AObject[], order = objects.map((o) => o.id as string)) => ({
  id: asExhibitId(`ex-${slug}`), slug, title: slug, layout: "narrative" as const, objects,
  sections: order.map((objectId, i) => ({ id: `s${i}`, title: `Part ${i}`, prose: "Some words.", objectId })),
});

let server: Server, at = "", tree: MemoryFilesystem;
/** The pictures that were asked for, and of those the ones whose download the browser ended. */
let asked: string[] = [], ended: string[] = [];
/** A picture that is held sends its first bytes only. */
let held = new Map<string, Promise<void>>();
function hold(name: string): () => void {
  let release!: () => void;
  held.set(name, new Promise((r) => { release = r; }));
  return release;
}

test.beforeEach(async () => {
  asked = []; ended = []; held = new Map();
  server = createServer(async (req, res) => {
    const path = new URL(req.url!, "http://x").pathname, elsewhere = !req.headers.host!.startsWith("localhost");
    if (path === "/host.html") return void res.writeHead(200, { "content-type": "text/html" }).end("<!doctype html><html lang=en><body></body></html>");
    if (path.startsWith("/element/")) return void res.writeHead(200, { "content-type": "text/javascript" }).end(await readFile(`${PACKAGE}dist/${path.slice(9)}`));
    const picture = /\/(?:assets|far)\/(\w+)\.svg$/.exec(path)?.[1];
    const body = elsewhere ? svg("#999") : await tryResolveFile(tree, decodeURIComponent(path).replace("/lib/", "").split("/")).then((file) => file?.readable());
    if (picture || /info\.json|\/map\/|\.webm/.test(path)) asked.push(picture ?? path);
    if (!body) return void res.writeHead(404, { "access-control-allow-origin": "*" }).end();
    const bytes = Buffer.from(await new Response(body).arrayBuffer());
    res.writeHead(200, { "content-type": path.endsWith(".svg") ? "image/svg+xml" : path.endsWith(".json") ? "application/json" : "application/octet-stream", "content-length": bytes.length, "cache-control": "max-age=600", "access-control-allow-origin": "*" });
    if (!picture) return void res.end(bytes);
    res.on("close", () => { if (!res.writableEnded) ended.push(picture); });
    res.write(bytes.subarray(0, 50));
    await held.get(picture);
    res.end(bytes.subarray(50));
  });
  await new Promise<void>((ready) => { server.listen(0, "localhost", ready); });
  const port = (server.address() as AddressInfo).port;
  at = `http://localhost:${port}`;
  const far = `http://127.0.0.1:${port}`, photos = ["p0", "p1", "p2", "p3", "p4", "p5"].map((id) => photo(id));
  const library: Library = { id: asLibraryId("l"), title: "Stories", exhibits: [
    story("photos", photos),
    story("shared", [photo("p0"), photo("again", "p0"), photo("p1")], ["p0", "p0", "again", "p1"]),
    story("to-iiif", [photo("p0"), { id: asObjectId("i"), label: "i", source: `${at}/iiif/i/info.json`, width: 1200, height: 800 }]),
    story("to-map", [photo("p0"), { id: asObjectId("m"), label: "m", source: `${at}/map/{z}/{x}/{y}.png`, width: 256, height: 256, tileSource: { kind: "xyz", template: `${at}/map/{z}/{x}/{y}.png`, minZoom: 0, maxZoom: 2, attribution: "" } as never }]),
    story("to-video", [photo("p0"), { id: asObjectId("v"), label: "v", source: `${at}/lib/v.webm`, mediaType: "video", duration: 2 }]),
    story("to-elsewhere", [photo("p0"), { id: asObjectId("f"), label: "f", source: `${far}/far/f.svg`, width: 1200, height: 800 }]),
  ] };
  tree = new MemoryFilesystem();
  await publishLibrary(tree, library, () => [], { baseUrl: `${at}/lib/`, getAsset: async (_, name) => svg(`#${name.charCodeAt(1)}5`), getThumbnail: async () => svg("#ccc") });
});
test.afterEach(() => { server.closeAllConnections(); server.close(); });

const viewer = (page: Page) => page.locator("archie-viewer");
/** The story `slug` in a page of the library's own server: as the site itself, or in a page that holds more. */
async function open(page: Page, slug: string, { site = true, line = {} as object, ahead = 0 } = {}): Promise<void> {
  // Each picture that is asked for with a low priority. A file that is opened has addresses which no server sees.
  await page.addInitScript((line) => {
    const low: string[] = Object.assign(window, { low: [] as string[] }).low;
    const { set, get } = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src")!;
    Object.defineProperty(HTMLImageElement.prototype, "src", { get, set(url: string) { if (url && this.fetchPriority === "low") low.push(url); set!.call(this, url); } });
    if (Object.keys(line).length > 0) Object.defineProperty(navigator, "connection", { value: line });
  }, line);
  await page.goto(`${at}/host.html${site ? `#/${slug}/narrative` : ""}`);
  await page.evaluate(([slug, site]) => {
    const el = document.createElement("archie-viewer");
    el.setAttribute("src", "/lib/");
    if (site) el.setAttribute("whole-page", ""); else el.setAttribute("target", `#/${slug}/narrative`);
    (el as HTMLElement).style.height = "700px";
    document.body.append(el, Object.assign(document.createElement("script"), { type: "module", src: "/element/archie-viewer.js" }));
  }, [slug, site] as const);
  await expect(viewer(page).locator(".narrative")).toBeVisible();
  await expect.poll(() => asked.length).toBeGreaterThan(ahead);
}
const next = (page: Page) => viewer(page).getByRole("button", { name: /^Next/ }).click();
const low = (page: Page) => page.evaluate(() => (window as never as { low: string[] }).low);
const sharp = (page: Page) => expect(viewer(page).getByText("Loading the image…")).toHaveCount(0);
/** Long enough for a request that should not be. */
async function noMore(page: Page, pictures: string[]): Promise<void> {
  await sharp(page);
  await page.waitForTimeout(700);
  expect(asked).toEqual(pictures);
}

test("the next picture comes when the present one is sharp, not sooner, and never more than one", async ({ page }) => {
  const release = hold("p0");
  await open(page, "photos");
  await page.waitForTimeout(700);
  expect(asked).toEqual(["p0"]);
  release();
  await expect.poll(() => asked).toEqual(["p0", "p1"]);
  await noMore(page, ["p0", "p1"]);
  expect((await low(page)).map((url) => url.split("/").pop())).toEqual(["p1.svg"]);
});

test("a walk to the end asks for each picture once, also for one that is stepped to while it comes", async ({ page }) => {
  const release = hold("p1");
  await open(page, "photos");
  await expect.poll(() => asked).toEqual(["p0", "p1"]);
  await next(page); // the page takes over the download that runs
  await page.waitForTimeout(700);
  expect([asked, ended]).toEqual([["p0", "p1"], []]);
  release();
  for (const last of ["p2", "p3", "p4", "p5"]) { await expect.poll(() => asked.at(-1)).toBe(last); await next(page); }
  await noMore(page, ["p0", "p1", "p2", "p3", "p4", "p5"]);
  expect(ended).toEqual([]);
});

for (const [how, act, after] of [
  ["a jump to a later section", (page: Page) => viewer(page).locator(".sections h2 button").nth(4).click(), ["p0", "p1", "p4", "p5"]],
  ["leaving the story", (page: Page) => viewer(page).locator("nav.pages").getByRole("link", { name: "Items" }).click(), ["p0", "p1"]],
] as const) {
  test(`${how} stops the picture that comes`, async ({ page }) => {
    hold("p1");
    await open(page, "photos");
    await expect.poll(() => asked).toEqual(["p0", "p1"]);
    await act(page);
    await expect.poll(() => ended).toEqual(["p1"]);
    await noMore(page, [...after]);
  });
}

test("sections that show one picture ask for nothing more, and the last of them for the next one", async ({ page }) => {
  await open(page, "shared");
  await noMore(page, ["p0"]);
  await next(page);
  await noMore(page, ["p0"]);
  expect(await low(page)).toEqual([]); // the browser would answer this one from its cache, so the server can't tell
  await next(page); // another item with the same file
  await expect.poll(() => asked).toEqual(["p0", "p1"]);
});

for (const slug of ["to-iiif", "to-map", "to-video", "to-elsewhere"]) {
  test(`nothing is asked for ahead: ${slug}`, async ({ page }) => {
    await open(page, slug);
    await noMore(page, ["p0"]);
    await next(page);
    await expect.poll(() => asked.length).toBeGreaterThan(1); // it was there to be asked for
  });
}

for (const line of [{ saveData: true, effectiveType: "4g" }, { saveData: false, effectiveType: "2g" }, { saveData: false, effectiveType: "slow-2g" }]) {
  test(`nothing is asked for ahead on this line: ${JSON.stringify(line)}`, async ({ page }) => {
    await open(page, "photos", { line });
    await noMore(page, ["p0"]);
  });
}

test("in a page that holds more, only after the visitor's first step", async ({ page }) => {
  await open(page, "photos", { site: false });
  await noMore(page, ["p0"]);
  await next(page);
  for (const last of ["p2", "p3", "p4", "p5"]) { await expect.poll(() => asked.at(-1)).toBe(last); await next(page); }
  await noMore(page, ["p0", "p1", "p2", "p3", "p4", "p5"]);
});

test("a library from a file has its pictures already, so none is read ahead", async ({ page }) => {
  await open(page, "photos");
  const files: Record<string, number[]> = {};
  for (const path of ["archie.json", "exhibits.json", "photos/manifest.json", "photos/readings.json", ...["p0", "p1"].map((p) => `photos/assets/${p}.svg`)]) {
    const file = await tryResolveFile(tree, path.split("/"));
    if (file) files[path] = [...new Uint8Array(await new Response(await file.readable()).arrayBuffer())];
  }
  const { zipSync } = (await import("node:module")).createRequire(`${PACKAGE}../render-core/package.json`)("fflate");
  const zip = [...zipSync(Object.fromEntries(Object.entries(files).map(([path, bytes]) => [path, new Uint8Array(bytes)])), { level: 0 })];
  await expect.poll(() => asked).toEqual(["p0", "p1"]);
  await page.evaluate(async (zip) => {
    (window as never as { low: string[] }).low.length = 0;
    const el = document.querySelector("archie-viewer")!;
    await el.openFile(new Blob([new Uint8Array(zip as number[])]));
    el.target = "#/photos/narrative";
  }, zip);
  await expect(viewer(page).locator(".narrative")).toBeVisible();
  await expect(viewer(page).locator(".openseadragon-canvas").first()).toBeVisible();
  await noMore(page, ["p0", "p1"]);
  expect(await low(page)).toEqual([]);
});
