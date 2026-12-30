// index.html of a published site is the address that people share. With scripts it is the reader; without them, from a
// disk, or when the reader cannot start, it is a plain page with everything the library lists (ADR-0014).
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { asExhibitId, asLibraryId, asObjectId, publishLibrary, readerFonts, type Library, type PublishOptions } from "@render/core";
import { NodeFilesystem } from "@render/core/node";
import { readerParts } from "../../../packages/render-core/src/publish/static-pages.js";
import { FONTS, PACKAGE } from "./element.js";

const picture = (colour: string) => `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='400' height='300'%3E%3Crect width='400' height='300' fill='%23${colour}'/%3E%3C/svg%3E`;
const exhibit = (slug: string, title: string, colour: string, more: object = {}) =>
  ({ id: asExhibitId(slug), slug, title, objects: [{ id: asObjectId(`${slug}-1`), label: `${title}, front`, source: picture(colour), width: 400, height: 300 }], ...more });
const library: Library = {
  id: asLibraryId("parish"), title: "Parish archive", summary: "Letters and houses of one parish.",
  exhibits: [exhibit("letters", "Letters", "cbd", { summary: "Two boxes." }), exhibit("houses", "Houses", "dcb"), exhibit("drafts", "Drafts", "bdc", { unlisted: true })],
};

let dir: string;
const publish = (to: string, opts: Partial<PublishOptions>) => publishLibrary(new NodeFilesystem(to), library, () => [], { baseUrl: "", notFoundPage: true, ...opts });
test.beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "archie-front-"));
  await publish(dir, { getViewerBundle: async () => new Map<string, string | ArrayBuffer>([
    ...await Promise.all((await readdir(`${PACKAGE}dist`)).map(async (name) => [name, await readFile(`${PACKAGE}dist/${name}`, "utf8")] as const)),
    ...await readerFonts(async (name) => new Uint8Array(await readFile(FONTS + name)).buffer),
  ]) });
});
test.afterAll(() => rm(dir, { recursive: true, force: true }));

/** The site in a sub-folder of a server, which shows 404.html for a wrong address. Returns the paths that were asked for. */
async function serve(page: Page, from = dir): Promise<string[]> {
  const asked: string[] = [];
  await page.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  await page.route("**/moved/parish/**", async (route) => {
    const path = new URL(route.request().url()).pathname.split("/moved/parish/")[1] || "index.html";
    asked.push(path);
    const body = await readFile(join(from, path)).catch(() => null);
    const contentType = { js: "text/javascript", json: "application/json", html: "text/html", woff2: "font/woff2" }[path.split(".").pop()!] ?? "application/octet-stream";
    await (body ? route.fulfill({ body, contentType }) : route.fulfill({ status: 404, contentType: "text/html", body: await readFile(join(from, "404.html")) }));
  });
  return asked;
}
const plain = (page: Page) => page.locator("body > main h1");
const card = (page: Page, name: string) => page.locator("archie-viewer a.card", { hasText: name });

for (const at of ["", "index.html"]) {
  test(`the shared address /${at} is the gallery, and Back returns to it`, async ({ page }) => {
    await serve(page);
    await page.goto(`./moved/parish/${at}`);
    await expect(card(page, "Letters")).toBeVisible();
    await expect(plain(page)).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/moved/parish/${at}(#/)?$`)); // the reader writes the place it shows
    await card(page, "Houses").click();
    await expect(page).toHaveURL(new RegExp(`/moved/parish/${at}#/houses`));
    await expect(card(page, "Houses")).toHaveCount(0);
    await page.goBack();
    await expect(card(page, "Houses")).toBeVisible();
  });
}

test("a link to a place opens that place, and a reload keeps it", async ({ page }) => {
  await serve(page);
  await page.goto("./moved/parish/#/letters/o/letters-1");
  const canvas = page.locator("archie-viewer .openseadragon-canvas").first();
  await expect(canvas).toBeVisible();
  await page.reload();
  await expect(canvas).toBeVisible();
});

test("the shared address of an exhibit with one picture opens it, and asks for the picture's code after the reader's first script", async ({ page }) => {
  const { exhibit, item, start } = readerParts(await readFile(`${PACKAGE}dist/archie-viewer.js`, "utf8"), () => true)!;
  const late = item.filter((name) => ![...start, ...exhibit].includes(name)).map((name) => `_viewer/${name}`);
  expect(late.length).toBeGreaterThan(0);
  const asked = await serve(page);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route("**/_viewer/archie-viewer.js*", async (route) => { await held; await route.fallback(); });
  await page.goto("./moved/parish/#/letters", { waitUntil: "commit" });
  await expect.poll(() => exhibit.every((name) => asked.includes(`_viewer/${name}`))).toBe(true);
  expect(asked.filter((path) => late.includes(path))).toEqual([]);
  release();
  await expect.poll(() => late.every((path) => asked.includes(path))).toBe(true);
  await expect(page.locator("archie-viewer .openseadragon-canvas").first()).toBeVisible();
});

test("the plain page is not seen before the gallery, and each file is asked for once", async ({ page }) => {
  const asked = await serve(page);
  let release!: () => void;
  const held = new Promise<void>((r) => { release = r; });
  await page.route("**/_viewer/archie-viewer.js*", async (route) => { await held; await route.fallback(); });
  await page.goto("./moved/parish/", { waitUntil: "commit" });
  await expect(page.getByText("Opening the library…")).toBeVisible();
  await expect(plain(page)).toBeAttached();
  await expect(plain(page)).toBeHidden();
  release();
  await expect(card(page, "Letters")).toBeVisible();
  await page.waitForLoadState("networkidle");
  expect(asked.filter((path, i) => asked.indexOf(path) !== i)).toEqual([]);
});

test("whichever script of the start does not arrive, no page stays empty", async ({ page }) => {
  test.slow();
  const parts = readerParts(await readFile(`${PACKAGE}dist/archie-viewer.js`, "utf8"), () => true)!;
  expect(parts.start.length).toBeGreaterThan(3);
  await serve(page);
  for (const name of ["archie-viewer.js", ...parts.start]) {
    await page.route(`**/_viewer/${name}*`, (route) => route.abort());
    await page.goto("./moved/parish/");
    await expect(plain(page), `index.html without ${name}`).toBeVisible();
    await expect(page.getByRole("alert")).toContainText("couldn’t be loaded");
    await page.goto("./moved/parish/viewer.html#/letters");
    await expect(page.getByRole("alert"), `viewer.html without ${name}`).toContainText("This library couldn’t be opened");
    await expect(page.getByRole("heading", { name: "Parish archive" })).toBeVisible();
    await page.unroute(`**/_viewer/${name}*`);
  }
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator("archie-viewer").getByRole("heading", { name: "Letters" }).first()).toBeVisible();
});

for (const at of ["index.html", "viewer.html"]) {
  const failure = (page: Page) => page.getByRole("alert").filter({ hasText: at === "index.html" ? "couldn’t be loaded" : "This library couldn’t be opened" });
  /** Open an item while the reader's first script is lost `times` times. Returns how many times the page itself was loaded. */
  async function openWithout(page: Page, times: number, answer: "arrives" | "is lost" | "has an error" = "arrives"): Promise<() => number> {
    await serve(page);
    let loads = 0;
    page.on("request", (request) => { if (request.isNavigationRequest()) loads++; });
    await page.route("**/_viewer/archie-viewer.js*", (route) => (times-- > 0 ? route.abort("connectionreset") : route.fallback()));
    await page.route(`**/moved/parish/${at}`, (route) => {
      if (route.request().isNavigationRequest() || answer === "arrives") return route.fallback();
      return answer === "is lost" ? route.abort() : route.fulfill({ status: 503, body: "" });
    });
    await page.goto(`./moved/parish/${at}#/letters/o/letters-1`);
    return () => loads;
  }

  test(`${at}: a script lost once, as when the network changes, does not stop the start`, async ({ page }) => {
    const loads = await openWithout(page, 1);
    await expect(page.locator("archie-viewer .openseadragon-canvas").first()).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/${at}#/letters/o/letters-1$`));
    await expect(failure(page)).toHaveCount(0);
    expect(loads()).toBe(2);
    expect(await page.evaluate(() => sessionStorage.length), "a later loss gets a start of its own").toBe(0);
  });

  test(`${at}: a script lost each time reloads the page once, and then says so`, async ({ page }) => {
    const loads = await openWithout(page, Infinity);
    await expect(failure(page)).toBeVisible();
    await page.waitForTimeout(500);
    expect(loads()).toBe(2);
  });

  // A reload while offline would lose the page, and with it the plain text or the way to it.
  for (const answer of ["is lost", "has an error"] as const) test(`${at}: the page stays, and says what is wrong, when the page itself ${answer}`, async ({ page }) => {
    const loads = await openWithout(page, Infinity, answer);
    await expect(failure(page)).toBeVisible();
    await page.waitForTimeout(500);
    expect(loads()).toBe(1);
  });

  for (const [what, without] of [
    ["storage", () => Object.defineProperty(window, "sessionStorage", { get() { throw new DOMException("no", "SecurityError"); } })],
    ["room in the storage", () => { Storage.prototype.setItem = () => { throw new DOMException("full", "QuotaExceededError"); }; }],
    ["AbortSignal.timeout", () => { delete (AbortSignal as { timeout?: unknown }).timeout; }],
  ] as const) test(`${at}: a browser without ${what} says at once what is wrong`, async ({ page }) => {
    await page.addInitScript(without);
    const loads = await openWithout(page, Infinity);
    await expect(failure(page)).toBeVisible();
    await page.waitForTimeout(500);
    expect(loads()).toBe(1);
  });
}

test("a script that arrives broken is a script that did not arrive", async ({ page }) => {
  await serve(page);
  await page.route("**/_viewer/archie-viewer.js*", (route) => route.fulfill({ contentType: "text/javascript", body: "export const x = {" }));
  await page.goto("./moved/parish/viewer.html");
  await page.getByRole("alert").getByRole("link", { name: "browse the library" }).click();
  await expect(plain(page)).toBeVisible();
  await page.goto("./moved/parish/");
  await expect(plain(page)).toBeVisible();
  await page.getByRole("link", { name: "Letters" }).click();
  await expect(page).toHaveURL(/\/letters\/index\.html$/);
  await expect(page.getByRole("heading", { name: "Letters", exact: true })).toBeVisible();
});

test("the plain page has a link of its own, and a visitor who reads the text stays with the text", async ({ page }) => {
  await serve(page);
  await page.goto("./moved/parish/");
  await expect(card(page, "Letters")).toBeVisible();
  const link = page.getByRole("link", { name: "Text version" });
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  await page.emulateMedia({ media: "print" });
  await expect(link, "a link does nothing on paper").toBeHidden();
  await page.emulateMedia({ media: "screen" });
  await link.focus();
  await page.keyboard.press("Enter");
  await expect(plain(page)).toBeVisible();
  await page.getByRole("link", { name: "Letters" }).click();
  await page.getByRole("link", { name: "Library" }).click();
  await expect(plain(page)).toBeVisible();
  await page.getByRole("link", { name: "Look at the exhibits" }).click();
  await expect(card(page, "Letters")).toBeVisible();
});

test("a wrong address leads to the library", async ({ page }) => {
  await serve(page);
  await page.goto("./moved/parish/letters/no/such/page");
  await page.getByRole("link", { name: "Go to Parish archive" }).click();
  await expect(card(page, "Letters")).toBeVisible();
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });
  test("the plain page has each listed exhibit with its picture and summary, and asks for nothing of the reader", async ({ page }) => {
    const asked = await serve(page);
    await page.goto("./moved/parish/");
    await expect(plain(page)).toBeVisible();
    await expect(page.locator("main li")).toHaveText([/Letters\s*Two boxes\./, /Houses/]);
    await expect(page.locator("main li img")).toHaveCount(2);
    await expect(page.getByRole("link", { name: "Look at the exhibits" })).toBeHidden(); // that page needs scripts
    expect(asked.filter((path) => /\.js(on)?$/.test(path))).toEqual([]);
    await page.getByRole("link", { name: "Letters" }).click();
    await expect(page).toHaveURL(/\/letters\/index\.html$/);
  });
});

test("from a disk it is the plain page, and it says why", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto(pathToFileURL(join(dir, "index.html")).href);
  await expect(plain(page)).toBeVisible();
  await expect(page.getByText("opened as a file")).toBeVisible();
  await expect.poll(() => page.locator("main li img").first().evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
  await page.getByRole("link", { name: "Letters" }).click();
  await expect(page.getByRole("heading", { name: "Letters", exact: true })).toBeVisible();
});

test("a site whose reader is elsewhere keeps the plain page", async ({ page }) => {
  const other = await mkdtemp(join(tmpdir(), "archie-front-"));
  try {
    await publish(other, { viewerBase: "https://viewer.example/" });
    await serve(page, other);
    await page.goto("./moved/parish/");
    await expect(plain(page)).toBeVisible();
    await expect(page.getByRole("link", { name: "Open the interactive viewer" })).toHaveAttribute("href", "https://viewer.example/");
    await expect(page.getByRole("link", { name: "Letters" })).toHaveAttribute("href", "letters/index.html");
  } finally { await rm(other, { recursive: true, force: true }); }
});
