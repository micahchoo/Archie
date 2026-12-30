// <archie-viewer> (packages/archie-viewer/dist, as it is committed) in a page of someone else. The pages here are made
// up, and live beside the published library.
import { readdir, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page } from "@playwright/test";
import { oneFile } from "../../../packages/archie-viewer/src/one-file.js";
import { singleFileFonts } from "@render/core";
import type { ArchieViewerElement } from "@render/reader/element";

export const PACKAGE = fileURLToPath(new URL("../../../packages/archie-viewer/", import.meta.url));
/** The one-file reader, put together as the export does it. */
export const wholeReader = async () => oneFile(await readFile(`${PACKAGE}dist-single/archie-viewer.single.js`, "utf8"), (name) => readFile(`${PACKAGE}dist/${name}`, "utf8"));
export const FONTS = fileURLToPath(new URL("../../studio/public/fonts/", import.meta.url));
/** The fonts as the one-file export holds them. */
export const inlineFonts = () => singleFileFonts(async (name) => new Uint8Array(await readFile(FONTS + name)).buffer);
export const PICTURE = '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="800"><rect width="1000" height="800" fill="#ccd"/><circle cx="150" cy="140" r="40"/><circle cx="850" cy="660" r="40"/></svg>';
const PIXEL = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=", "base64");

declare global {
  interface HTMLElementTagNameMap { "archie-viewer": ArchieViewerElement }
  interface Window { el: ArchieViewerElement; fixture: Record<string, string> & { fs: never; longIds: string[] } }
}

let fixture: Promise<string> | undefined;
/** The library that the reader's contracts are about, published in the browser. */
export const fixtureCode = () => fixture ??= createRequire(`${PACKAGE}package.json`)("esbuild").build({
  entryPoints: [fileURLToPath(new URL("contract-library.ts", import.meta.url))], bundle: true, format: "esm", platform: "browser", write: false, logLevel: "silent",
}).then((built: { outputFiles: { text: string }[] }) => built.outputFiles[0]!.text);

export interface Log { errors: string[]; remote: string[]; missing: string[] }

/** Open a page that holds `body`. Every request that leaves this computer is in `remote`; tracker.test answers. */
export async function openPage(page: Page, body: string, { head = "", policy = "", at = "host.html" } = {}): Promise<Log> {
  const log: Log = { errors: [], remote: [], missing: [] };
  page.on("pageerror", (e) => log.errors.push(e.message));
  page.on("console", (m) => { if (/Content[- ]Security[- ]Policy|Illegal invocation/.test(m.text()) && !m.text().includes("/favicon.ico")) log.errors.push(m.text()); });
  page.on("response", (r) => { if (r.status() === 404) log.missing.push(r.url()); });
  await page.route(/^https?:\/\/(?!localhost)/, async (route) => {
    const url = route.request().url();
    log.remote.push(url);
    if (!url.startsWith("https://tracker.test/")) return route.abort();
    const headers = { "access-control-allow-origin": "*" };
    if (url.endsWith(".wav")) return; // a recording whose server never answers
    return url.endsWith(".svg") ? route.fulfill({ headers, contentType: "image/svg+xml", body: PICTURE }) : route.fulfill({ headers, contentType: "image/png", body: PIXEL });
  });
  await page.route("**/element/*.js", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop()!;
    await route.fulfill({ contentType: "text/javascript", body: name === "fixture.js" ? await fixtureCode() : await readFile(`${PACKAGE}dist/${name}`) });
  });
  await page.route(`**/${at}`, (route) => route.fulfill({
    contentType: "text/html", headers: policy ? { "content-security-policy": policy } : {},
    body: `<!doctype html><html lang="en"><head><meta name="viewport" content="width=device-width">${head}</head><body>${body}<script type="module" src="/viewer/element/archie-viewer.js"></script></body></html>`,
  }));
  await page.goto(`./${at}`);
  return log;
}

/** The published library, or some of its exhibits' files, as the bytes of an `.archie.zip`. */
export async function publishedZip(wanted: (path: string) => boolean = () => true): Promise<Uint8Array> {
  const root = fileURLToPath(new URL("../public/published/", import.meta.url));
  const { zipSync } = createRequire(fileURLToPath(new URL("../../../packages/render-core/package.json", import.meta.url)))("fflate");
  const files: Record<string, Uint8Array> = {};
  for (const file of await readdir(root, { recursive: true, withFileTypes: true })) {
    const path = `${file.parentPath}/${file.name}`.slice(root.length).replace(/^\//, "");
    if (file.isFile() && wanted(path)) files[path] = await readFile(root + path);
  }
  return zipSync(files, { level: 0 });
}

export const PUBLISHED = 'src="/viewer/published/"';

/** An element with the contract library in it. */
export async function openContracts(page: Page, { offline = false, style = "height:800px", head = "", policy = "" } = {}): Promise<Log> {
  const log = await openPage(page, "", { head, policy });
  await page.evaluate(async ([offline, style]) => {
    const code = "/viewer/element/fixture.js";
    window.fixture = await (await import(code)).readerContractFixture();
    window.el = document.createElement("archie-viewer") as ArchieViewerElement;
    window.el.offline = offline as boolean;
    window.el.style.cssText = style as string;
    document.body.append(window.el);
    await window.el.openLibraryFs(window.fixture.fs);
  }, [offline, style] as const);
  return log;
}

export const go = (page: Page, address: string) => page.evaluate((to) => { window.el.target = to; }, address);
export const goToNote = (page: Page, id: string, slug = "contracts") =>
  page.evaluate(([id, slug]) => { window.el.target = `#/${slug}/a/${window.fixture[id!]}`; }, [id, slug] as const);

export const card = (page: Page | Locator, text: string | RegExp = "") => page.locator(".open-note", { hasText: text });
export const row = (page: Page | Locator, text: string) => page.locator(".notes-list button", { hasText: text });
/** The row of the note that is open: it says its place and leaves the words to the note. */
export const openRow = (page: Page | Locator, place: string) => page.locator('.notes-list [aria-current="true"]', { hasText: place });
/** The marks of the notes on the picture. */
export const marks = (page: Page | Locator) => page.locator('[id^="archie-region-"]');
export const reading = (page: Page | Locator, name: string) => page.locator(".legend").getByRole("radio", { name });

/** The camera has brought this note's mark, whole and enlarged, into the middle of the picture. */
export async function framed(page: Page, label: string): Promise<void> {
  await expect.poll(() => page.evaluate((label) => {
    const root = window.el.shadowRoot!;
    const mark = root.querySelector(`[id^="archie-region-"][aria-label="${label}"]`)?.getBoundingClientRect();
    const stage = root.querySelector(".openseadragon-container")?.getBoundingClientRect();
    if (!mark || !stage) return "not there";
    const off = (a: number, b: number, size: number) => Math.abs(a - b) / size;
    const slack = stage.height * 0.03; // the picture can open just before the canvas learns that the note took some of its height
    return mark.left >= stage.left && mark.right <= stage.right && mark.top >= stage.top - slack && mark.bottom <= stage.bottom + slack
      && mark.width > stage.width / 5
      && off((mark.left + mark.right) / 2, (stage.left + stage.right) / 2, stage.width) < 0.1
      && off((mark.top + mark.bottom) / 2, (stage.top + stage.bottom) / 2, stage.height) < 0.1 ? "framed" : JSON.stringify({ mark, stage });
  }, label), { message: `the camera is on “${label}”` }).toBe("framed");
}

/** Hold every answer to `url` until the function that comes back is called. */
export async function hold(page: Page, url: string | RegExp): Promise<{ asked: Promise<string>; answer: () => void }> {
  let answer!: () => void, ask!: (url: string) => void;
  const held = new Promise<void>((r) => { answer = r; });
  const asked = new Promise<string>((r) => { ask = r; });
  await page.route(url, async (route) => {
    ask(route.request().url());
    await held;
    await route.fallback().catch(() => {}); // the page can have given it up
  });
  return { asked, answer };
}
