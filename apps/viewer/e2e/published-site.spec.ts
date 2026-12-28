// viewer.html of a published site, in a subfolder of a server: the page that publishing writes, and the reader's files.
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { asLibraryId, fontsForPage } from "@render/core";
import { viewerShellHtml } from "../../../packages/render-core/src/publish/static-pages.js";
import { FONTS, PACKAGE } from "./element.js";
import { goOffline } from "./offline.js";

async function openSite(page: Page, hash = ""): Promise<string[]> {
  await goOffline(page);
  const missing: string[] = [];
  page.on("response", (r) => { if (r.status() === 404) missing.push(r.url()); });
  await page.route("**/published/viewer.html", async (route) => route.fulfill({
    contentType: "text/html", body: viewerShellHtml({ id: asLibraryId("l"), title: "Site", exhibits: [] }, { fonts: fontsForPage(await readFile(`${FONTS}fonts.css`, "utf8")) }),
  }));
  await page.route("**/published/_viewer/*", async (route) => {
    const name = new URL(route.request().url()).pathname.split("/").pop()!;
    if (name.endsWith(".woff2")) return route.fulfill({ contentType: "font/woff2", body: await readFile(FONTS + name) });
    await route.fulfill({ contentType: "text/javascript", body: await readFile(`${PACKAGE}dist/${name}`) });
  });
  await page.goto(`./published/viewer.html${hash}`);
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
  await expect(page.locator("button.object").first()).toBeVisible();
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
