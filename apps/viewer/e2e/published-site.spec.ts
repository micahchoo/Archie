// viewer.html of a published site, in a subfolder of a server: the page that publishing writes, and the reader's files.
import { readFile } from "node:fs/promises";
import { devices, expect, test, type Page } from "@playwright/test";
import { asLibraryId, fontsForPage, readerFonts } from "@render/core";
import { viewerShellHtml } from "../../../packages/render-core/src/publish/static-pages.js";
import { FONTS, PACKAGE } from "./element.js";
import { goOffline } from "./offline.js";

// A test can end while a stand-in still asks the server, as in missing-part.spec.ts.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** `laraz` holds the font of the headings back until it resolves. */
async function openSite(page: Page, hash = "", laraz: Promise<void> = Promise.resolve()): Promise<string[]> {
  await goOffline(page);
  const missing: string[] = [];
  page.on("response", (r) => { if (r.status() === 404) missing.push(r.url()); });
  await page.route("**/published/viewer.html", async (route) => route.fulfill({
    contentType: "text/html", body: viewerShellHtml({ id: asLibraryId("l"), title: "Site", exhibits: [] }, { fonts: fontsForPage(await readFile(`${FONTS}fonts.css`, "utf8")) }),
  }));
  await page.route("**/published/_viewer/*", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop()!;
    if (name.startsWith("LARAZ")) await laraz;
    if (name.endsWith(".woff2")) return route.fulfill({ contentType: "font/woff2", body: await readFile(FONTS + name) });
    await route.fulfill({ contentType: "text/javascript", body: await readFile(`${PACKAGE}dist/${name}`) });
  });
  await page.goto(`./published/viewer.html${hash}`, { waitUntil: "commit" }); // a font that is held back holds the load event too
  return missing;
}

test("the address, the title and Back follow the visitor, and a reload keeps the place", async ({ page }) => {
  const missing = await openSite(page);
  await page.locator("a.card", { hasText: "Archie, Annotated" }).click();
  await expect(page.locator(".narrative")).toBeVisible();
  await expect(page).toHaveURL(/\/published\/viewer\.html#\/screenshots/);
  await expect(page).toHaveTitle(/^Archie, Annotated/);
  await page.locator(".sections h2 button").nth(3).click();
  const place = /#\/screenshots\/s\/sec-4$/;
  await expect(page).toHaveURL(place);
  await page.reload();
  await expect(page.locator('.sections [aria-current="true"]')).toBeVisible();
  await expect(page).toHaveURL(place);
  await page.goBack();
  await expect(page.locator("a.card").first()).toBeVisible();
  expect(missing).toEqual([]);
  expect(await page.evaluate(() => ["Archie UI", "Archie Heading", "Archie Text"].filter((f) => ![...document.fonts].some((face) => face.family.includes(f) && face.status === "loaded")))).toEqual([]);
});

test("a link cannot put another library in the site", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await openSite(page, "#/voynich?src=https%3A%2F%2Felsewhere.example%2Flibrary%2F");
  await expect(page.locator(".object").first()).toBeVisible();
  expect(asked.filter((url) => url.startsWith("https://elsewhere.example/"))).toEqual([]);
});

test("its letters have the sizes of the Viewer", async ({ page }) => {
  const sizes = async () => {
    await expect(page.locator("a.card").first()).toBeVisible();
    await expect(page.locator(".gallery .views button").first()).toBeVisible(); // they come later than the cards
    return page.evaluate(() => {
      const root = document.querySelector("archie-viewer")?.shadowRoot ?? document;
      return ["h1", ".c-title", ".desc", ".views button"].map((s) => getComputedStyle(root.querySelector(`.gallery ${s}`)!).fontSize);
    });
  };
  await openSite(page);
  const site = await sizes();
  await page.goto("./");
  expect(site).toEqual(await sizes());
  expect(site[0]).toBe("32px");
});

// A page moves when a line breaks at another word in the font that the text waits in. The heights of the titles are compared and not
// the browser's layout-shift score, because that one arrives at a time of its own. The waiting font has the right widths on
// average, so a title that only just fits can still break elsewhere: hence many titles, and a limit.
const TITLES = [
  "Letters, Maps and Portraits of the Early Botanical Illustrators", "The Rosettes Foldout and Its Many Possible Interpretations", "The Whole Manuscript, Page by Page and Line by Line",
  "Reading the Unreadable: Three Centuries of Failed Solutions", "Where Languages Go Silent", "A Sampler of Recordings, Photographs and Moving Pictures", "Women at Work in the Harbour, 1890 to 1925",
  "A History of the Town in Forty Photographs", "Birds of the Northern Coast and the Islands", "Quilts, Kites and Paper Flowers", "The Fire of 1871 and the City That Followed", "Postcards from Abroad",
  "Voices of the Community Archive", "How the River Was Moved", "Family Albums from the Second World War", "The Lost Gardens of the Old Hospital", "Signs, Shopfronts and Painted Walls",
  "Drawings Made by Children in the Camp", "Tools of the Bookbinder", "A Year in the Life of a Lighthouse Keeper",
];
for (const [screen, viewport] of [["a phone", devices["Pixel 5"].viewport], ["a desktop", { width: 1280, height: 800 }]] as const) {
  test(`on ${screen} the titles keep their lines when their font comes`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route("**/published/images.json*", (route) => route.abort());
    await page.route("**/published/exhibits.json*", async (route) => {
      const { library } = await (await route.fetch()).json();
      await route.fulfill({ json: { library: { ...library, title: "The Library of Undeciphered Manuscripts and Silent Languages" }, exhibits: TITLES.map((title, order) => ({ slug: `title-${order}`, title, order })) } });
    });
    let release!: () => void;
    await openSite(page, "", new Promise((resolve) => { release = resolve; }));
    await expect(page.locator("a.card")).toHaveCount(TITLES.length);
    const loading = () => page.evaluate(() => [...document.fonts].filter((f) => f.status === "loading").map((f) => `${f.family} ${f.unicodeRange.slice(0, 7)}`));
    await expect.poll(loading).toEqual([expect.stringMatching(/Archie Heading.* U\+20-2B/)]); // only LARAZ is not there
    const heights = () => page.evaluate(() => [...document.querySelector("archie-viewer")!.shadowRoot!.querySelectorAll(".gallery h1, .gallery .c-title")]
      .map((e) => `${e.textContent!.trim()}: ${e.getBoundingClientRect().height.toFixed(1)}`));
    const waiting = await heights();
    release();
    await expect.poll(loading).toEqual([]);
    const moved = (await heights()).filter((title, i) => title !== waiting[i]);
    expect(moved.length, moved.join("\n")).toBeLessThanOrEqual(3);
  });
}

// What comes late must find its place free. Each file waits until the page has drawn without it, in the order of a slow line.
for (const [screen, device] of [["a phone", devices["Pixel 5"]], ["a desktop", { viewport: { width: 1280, height: 800 } }]] as const) {
  for (const [place, hash] of [["the gallery", ""], ["the items", "#/voynich"], ["the narrative", "#/screenshots"], ["an item", "#/voynich/o/ex-voynich.o2"]] as const) {
    test(`on ${screen} nothing moves on ${place} while the rest arrives`, async ({ browser, baseURL }) => {
      const context = await browser.newContext({ ...device, baseURL: baseURL! });
      const page = await context.newPage();
      await page.addInitScript(() => {
        const w = window as unknown as { shifts: number[] };
        w.shifts = [];
        new PerformanceObserver((list) => { for (const e of list.getEntries()) w.shifts.push((e as unknown as { value: number }).value); }).observe({ type: "layout-shift", buffered: true });
      });
      const frames = () => page.evaluate(() => new Promise<void>((done) => { let n = 10; const next = () => (n-- ? requestAnimationFrame(next) : done()); next(); }));
      const gates = [/\/exhibits\.json/, /\/manifest\.json/, /\/images\.json/].map((url) => {
        let open!: () => void;
        const opened = new Promise<void>((resolve) => { open = resolve; });
        return { url, open, opened };
      });
      for (const { url, opened } of gates) await page.route(url, async (route) => { await opened; await route.continue(); });
      let laraz!: () => void;
      await openSite(page, hash, new Promise((resolve) => { laraz = resolve; }));
      await expect(page.locator("archie-viewer .shell")).toBeVisible();
      for (const { open } of gates) { await frames(); open(); await page.waitForTimeout(300); }
      laraz();
      await page.waitForLoadState("networkidle");
      await frames();
      const shifts = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts);
      expect(shifts.reduce((sum, value) => sum + value, 0), shifts.map((v) => v.toFixed(4)).join(" + ")).toBeLessThan(0.03);
      await context.close();
    });
  }
}

test("a font of the device is called before a text waits in it, on a page of Archie and not on a page of others", async () => {
  const css = await readFile(`${FONTS}fonts.css`, "utf8"), called = (text: string) => [...text.matchAll(/::\w+\{font-family:([^}]*)\}/g)].flatMap((m) => m[1]!.replaceAll('"', "").split(",")).sort();
  const ofTheDevice = [...css.matchAll(/@font-face\{font-family:"([^"]+ for \w+)"[^}]*src:local/g)].map((m) => m[1]!).sort();
  expect(ofTheDevice.length).toBeGreaterThan(4);
  expect(called(css)).toEqual(ofTheDevice);
  expect(called(fontsForPage(css))).toEqual(ofTheDevice);
  const forOthers = (await readerFonts(async (name) => new Uint8Array(await readFile(FONTS + name)).buffer)).get("fonts.css") as string;
  expect(called(forOthers)).toEqual([]);
});

test("each font that a text waits in is declared, and has a place in a token", async () => {
  const css = await readFile(`${FONTS}fonts.css`, "utf8"), tokens = await readFile(new URL("../../../packages/render-core/src/tokens.css", import.meta.url), "utf8");
  const standIns = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((m) => m[1]!).sort();
  expect(standIns(tokens.replace(/\/\*.*?\*\//gs, ""), /"([^"]+ for \w+)"/g)).toEqual(standIns(css, /@font-face\{font-family:"([^"]+ for \w+)"/g));
});
