import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { goOffline, inkOf, screenshotNotes } from "./offline.js";

const SAVED_ARCHIVE = fileURLToPath(new URL("../libraries/archie-library.archie.zip", import.meta.url));

/** Two readers with two libraries on one page that belongs to someone else (e2e/two-readers/). The libraries
 *  have the same exhibits, items and notes under the same names, and differ only in their words: whatever one
 *  reader keeps where the other can find it then shows up as the wrong word. */

test.use({ viewport: { width: 1440, height: 900 } });

const WORDS = {
  narrow: { library: "The Narrow Library", exhibit: "The Narrow Manuscript", story: "Narrow, Annotated" },
  wide: { library: "The Wide Library", exhibit: "The Wide Manuscript", story: "Wide, Annotated" },
};
type Side = keyof typeof WORDS;

async function openBoth(page: Page, baseURL: string, places: Record<Side, string>) {
  await goOffline(page);
  const starts = new URLSearchParams();
  for (const side of ["narrow", "wide"] as const) {
    const tree = new URL(`library-${side}`, baseURL).href;
    starts.set(side, `${places[side]}?src=${encodeURIComponent(tree)}`);
    await page.route(`${tree}/**`, async (route) => {
      const path = new URL(route.request().url()).pathname.split(`/library-${side}/`)[1]!;
      const bytes = await readFile(new URL(`../public/published/${path}`, import.meta.url)).catch(() => null);
      if (!bytes) return route.fulfill({ status: 404, body: "" });
      if (!path.endsWith(".json")) return route.fulfill({ body: bytes });
      return route.fulfill({ contentType: "application/json", body: bytes.toString()
        .replaceAll("Archie Library", WORDS[side].library)
        .replaceAll("Pages of the Voynich Manuscript", WORDS[side].exhibit)
        .replaceAll("Archie, Annotated", WORDS[side].story) });
    });
  }
  await page.goto(`./two-readers/?${starts}`);
  return { narrow: page.locator("#narrow"), wide: page.locator("#wide") };
}

const here = (reader: Locator) => reader.getByRole("navigation", { name: "Breadcrumb" }).locator("[aria-current=page]");
const card = (reader: Locator, title: string) => reader.locator("a.card", { hasText: title });
const items = (reader: Locator) => reader.locator("button.object");
const note = (reader: Locator) => reader.locator(".open-note");
const finder = (reader: Locator) => reader.getByRole("dialog").filter({ has: reader.page().getByLabel("Search notes and tags") });

/** What a visitor can tell about a reader: all its words, what is open in it. */
const look = (reader: Locator) => reader.evaluate((el) => ({
  words: (el as HTMLElement).innerText.replace(/\s+/g, " "),
  dialogs: el.querySelectorAll('[role="dialog"]').length,
}));

/** The same, when nothing arrives any more: a cover that does not load, or the page's own letters, change it. */
async function lookAtRest(reader: Locator) {
  let last = await look(reader);
  await expect(async () => {
    const before = last;
    await reader.page().waitForTimeout(300);
    last = await look(reader);
    expect(last).toEqual(before);
  }).toPass();
  return last;
}

/** The ids that more than one element has. */
const repeatedIds = (page: Page) => page.evaluate(() => {
  const all = [...document.querySelectorAll("[id]")].map((el) => el.id);
  return all.filter((id, i) => all.indexOf(id) !== i);
});

/** Everything of `inner` is inside `outer`. */
async function expectInside(inner: Locator, outer: Locator) {
  const [a, b] = [(await inner.boundingBox())!, (await outer.boundingBox())!];
  expect(a.x).toBeGreaterThanOrEqual(b.x - 1);
  expect(a.y).toBeGreaterThanOrEqual(b.y - 1);
  expect(a.x + a.width).toBeLessThanOrEqual(b.x + b.width + 1);
  expect(a.y + a.height).toBeLessThanOrEqual(b.y + b.height + 1);
}

test("each reader opens its own library, and what is done in one does not reach the other", async ({ page, baseURL }) => {
  const readers = await openBoth(page, baseURL!, { narrow: "#/", wide: "#/" });
  for (const side of ["narrow", "wide"] as const) await expect(readers[side].locator("h1")).toHaveText(WORDS[side].library);
  const pageBefore = await page.evaluate(() => [location.href, history.length, document.title]);

  for (const [side, otherSide] of [["narrow", "wide"], ["wide", "narrow"]] as const) {
    const reader = readers[side], other = readers[otherSide];
    const words = WORDS[side];
    const otherLook = await lookAtRest(other);
    const undisturbed = async () => expect(await look(other)).toEqual(otherLook);

    await test.step(`${side}: open an exhibit and an item`, async () => {
      await card(reader, words.exhibit).click();
      await expect(here(reader)).toHaveText(words.exhibit);
      await items(reader).first().click();
      await expect(reader.locator(".reader")).toBeVisible();
      await undisturbed();
    });

    await test.step(`${side}: open a note`, async () => {
      await reader.locator(".reader aside li button").first().click();
      await expect(note(reader)).toBeVisible();
      await undisturbed();
    });

    await test.step(`${side}: search, and go to what was found`, async () => {
      await page.keyboard.press("Escape"); // the note
      await expect(note(reader)).toHaveCount(0);
      await reader.locator("button.finder-trigger").click();
      await expect(finder(reader)).toBeVisible();
      await expectInside(finder(reader), reader);
      await undisturbed();
      await finder(reader).getByLabel("Search notes and tags").fill("rosettes");
      await finder(reader).locator("li button").first().click();
      await expect(finder(reader)).toHaveCount(0);
      await expect(note(reader)).toBeVisible();
      await undisturbed();
    });

    await test.step(`${side}: go back up to the library`, async () => {
      for (let i = 0; i < 4 && !(await items(reader).first().isVisible()); i++) {
        await page.keyboard.press("Escape");
        await items(reader).first().waitFor({ state: "visible", timeout: 500 }).catch(() => {}); // not yet: once more
      }
      await expect(items(reader).first()).toBeVisible();
      await reader.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link").first().click();
      await expect(reader.locator("h1")).toHaveText(words.library);
      await undisturbed();
    });

    await test.step(`${side}: read a narrative`, async () => {
      await card(reader, words.story).click();
      await expect(here(reader)).toHaveText(words.story);
      await expect(reader.locator(".narrative")).toBeVisible();
      await undisturbed();
    });
  }

  expect(await page.evaluate(() => [location.href, history.length, document.title]), "the page is not the readers'").toEqual(pageBefore);
  expect(await repeatedIds(page)).toEqual([]);
});

test("two images with an open note are two images: their marks and their ids do not mix", async ({ page, baseURL }) => {
  const { ulid } = (await screenshotNotes(baseURL!)).find((n) => n.halo)!;
  const { narrow, wide } = await openBoth(page, baseURL!, { narrow: `#/screenshots/a/${ulid}`, wide: `#/screenshots/a/${ulid}` });
  for (const reader of [narrow, wide]) await expect(reader.locator('[id^="archie-selection-halo"]')).toBeVisible();
  expect(await repeatedIds(page)).toEqual([]);
});

test("a key goes to the reader that was used last, and to no reader before one was used", async ({ page, baseURL }) => {
  const { narrow, wide } = await openBoth(page, baseURL!, { narrow: "#/voynich/o/ex-voynich.o1", wide: "#/voynich/o/ex-voynich.o1" });
  for (const reader of [narrow, wide]) await expect(reader.locator(".reader aside li button").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(narrow.locator(".reader")).toBeVisible();
  await expect(wide.locator(".reader")).toBeVisible();

  await wide.locator(".reader aside h2, .reader aside header").first().click();
  await page.keyboard.press("Escape");
  await expect(items(wide).first()).toBeVisible();
  await expect(narrow.locator(".reader")).toBeVisible();
});

test("a reader 380 px wide on a wide page has the phone's layout, and its dialogs stay in it", async ({ page, baseURL }) => {
  const { narrow, wide } = await openBoth(page, baseURL!, { narrow: "#/voynich/o/ex-voynich.o1", wide: "#/voynich/o/ex-voynich.o1" });
  const parts = async (reader: Locator) => {
    await expect(reader.locator(".reader .panel")).toBeVisible();
    return { stage: (await reader.locator(".reader > main").boundingBox())!, panel: (await reader.locator(".reader .panel").boundingBox())! };
  };
  const phone = await parts(narrow);
  expect(phone.stage.width).toBeGreaterThan(370);
  expect(phone.panel.width).toBe(380);
  expect(phone.panel.y).toBeGreaterThanOrEqual(phone.stage.y + phone.stage.height - 1);
  await expect(narrow.getByRole("separator")).toHaveCount(0);
  const desk = await parts(wide);
  expect(desk.panel.x).toBeGreaterThan(desk.stage.x + desk.stage.width - 1);
  await expect(wide.getByRole("separator")).toHaveCount(1);

  for (const reader of [narrow, wide]) {
    await reader.getByRole("button", { name: /^share/i }).first().click();
    await expectInside(reader.getByRole("dialog"), reader);
    await page.keyboard.press("Escape");
    await expect(reader.getByRole("dialog")).toHaveCount(0);
  }
});

test("a library file that is dropped on one reader opens in that one", async ({ page, baseURL }) => {
  const { narrow, wide } = await openBoth(page, baseURL!, { narrow: "#/", wide: "#/" });
  const wideLook = await lookAtRest(wide);
  await page.route("**/dropped.archie.zip", (route) => route.fulfill({ path: SAVED_ARCHIVE }));
  await narrow.getByRole("button", { name: /open another library/i }).click();
  await narrow.locator(".topbar, .hall").first().evaluate(async (el) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([await (await fetch("dropped.archie.zip")).blob()], "dropped.archie.zip"));
    el.dispatchEvent(new DragEvent("drop", { dataTransfer, bubbles: true, cancelable: true }));
  });
  await expect(narrow.locator("h1")).toHaveText("Archie, Annotated"); // the only exhibit in the file
  // Its pictures come out of the file.
  await expect.poll(() => inkOf(narrow.locator(".openseadragon-canvas canvas").first())).toBeGreaterThan(50);
  expect(await look(wide)).toEqual(wideLook);
  await card(wide, WORDS.wide.exhibit).click();
  await expect(here(wide)).toHaveText(WORDS.wide.exhibit);
  await expect(narrow.locator("h1")).toHaveText("Archie, Annotated"); // the only exhibit in the file
});
