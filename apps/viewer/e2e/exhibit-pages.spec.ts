import { expect, test, type Locator, type Page } from "@playwright/test";
import { openPage, PUBLISHED } from "./element.js";
import { goOffline } from "./offline.js";

// The Notes and About pages of an exhibit (ADR-0021, amendment of 2026-12-28).
// `screenshots`: 16 items, a narrative, 62 notes, all in readings. `voynich-reading`: a narrative with general notes too.

const link = (page: Page, name: string) => page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link", { name, exact: true });
const rows = (page: Page) => page.locator(".notes-page li");
const found = (page: Page) => page.locator(".notes-page .found");
const list = (page: Page) => page.locator(".notes-page");
const top = (page: Page) => list(page).evaluate((el) => el.scrollTop);

test("an exhibit has its pages as links, each with an address, and none that has nothing on it", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  const names = page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link");
  await expect(names).toHaveText(["Items", "Notes", "Narrative", "About"]);
  await link(page, "Notes").click();
  await expect(page).toHaveURL(/#\/voynich-reading\/notes$/);
  await expect(link(page, "Notes")).toHaveAttribute("aria-current", "page");
  await expect(page).toHaveTitle("Notes — Reading the Unreadable — Archie Library");
  await link(page, "About").click();
  await expect(page).toHaveTitle("About — Reading the Unreadable — Archie Library");
  await expect(page).toHaveURL(/#\/voynich-reading\/about$/);
  await page.goBack();
  await expect(rows(page)).toHaveCount(55);
  await page.goBack();
  await expect(page.locator(".sections")).toBeVisible();

  // No narrative, so no such page, and its address opens the exhibit.
  await page.goto("./#/voynich/narrative");
  await expect(names).toHaveText(["Items", "Notes", "About"]);
  await expect(page.locator(".object").first()).toBeVisible();
});

test("the notes are found by their words and tags, and by their reading", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading/notes");
  await expect(rows(page)).toHaveCount(55);
  await expect(found(page)).toHaveText("55");

  await page.getByLabel("Show notes of").selectOption({ label: "Hoax reading" });
  await expect(found(page)).toHaveText(/^\d+ of 55$/);
  const inHoax = await rows(page).count();
  expect(inHoax).toBeGreaterThan(0);
  expect(inHoax).toBeLessThan(55);
  await expect(rows(page).locator(".name", { hasNotText: "Hoax reading" })).toHaveCount(0);

  // The keys of the search go to the field, because the search is on this page.
  await page.locator("h1").click();
  await page.keyboard.press("/");
  const field = page.getByRole("searchbox", { name: "Search notes and tags" });
  await expect(field).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await field.fill("no note has these words");
  await expect(rows(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Show all notes" }).click();
  await expect(rows(page)).toHaveCount(55);
  await expect(field).toBeFocused();
});

test("a search offers a shorter word that finds more, and says how many", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading/notes");
  const field = page.getByRole("searchbox", { name: "Search notes and tags" }), also = page.getByRole("button", { name: /^plant \(\d+\)$/ });
  await field.fill("plants");
  const few = await rows(page).count(), many = Number(/\d+/.exec(await also.innerText())![0]);
  expect(many).toBeGreaterThan(few);
  await also.click();
  await expect(field).toHaveValue("plant");
  await expect(rows(page)).toHaveCount(many);
  await expect(also).toHaveCount(0);
});

test("a word with a typing mistake finds what is close, and the list says so", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading/notes");
  const field = page.getByRole("searchbox", { name: "Search notes and tags" }), close = page.getByRole("status").filter({ hasText: "These are close" });
  await field.fill("manuscript");
  const right = await rows(page).count();
  expect(right).toBeGreaterThan(0);
  await expect(close).toHaveCount(0);
  await field.fill("manuscirpt");
  await expect(close).toHaveText("Nothing has “manuscirpt”. These are close:");
  expect(await rows(page).count()).toBeGreaterThanOrEqual(right);
  await field.fill('"manuscirpt"');
  await expect(rows(page)).toHaveCount(0);
  await expect(close).toHaveCount(0);

  await field.fill("Voynitch");
  await expect(close).toHaveText("Nothing has “Voynitch”. These are close:");
  await expect(rows(page).filter({ hasText: "Voynich" }).first()).toBeVisible();

  // The library: its exhibits and its images are one list.
  await page.goto("./#/");
  await page.locator("input.search").fill("roseta");
  await expect(close).toHaveText("Nothing has “roseta”. These are close:");
  await expect(page.locator("a.card").filter({ hasText: "The Rosettes" })).toBeVisible();
  await expect(page.locator("a.tile").filter({ hasText: /rosette/i }).first()).toBeVisible();
});

test("a note opens on its item, and Back leads to its row: same search, same place", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/notes");
  await expect(rows(page)).toHaveCount(62);
  await page.getByRole("searchbox").fill("the");
  await expect(found(page)).toHaveText(/ of 62$/);
  const row = rows(page).nth(20).getByRole("link");
  await row.scrollIntoViewIfNeeded();
  const before = await top(page);
  expect(before).toBeGreaterThan(200);
  const words = (await row.locator(".text").innerText()).slice(0, 25);
  await row.click();
  await expect(page.locator(".open-note")).toContainText(words);
  await expect(page).toHaveURL(/#\/screenshots\/a\//);

  for (const back of ["Back", "Escape", "the link of the page", "Back after a reload"] as const) {
    if (back === "Escape") { await page.keyboard.press("Escape"); await expect(page.locator(".open-note")).toHaveCount(0); await page.keyboard.press("Escape"); }
    else if (back === "the link of the page") await link(page, "Notes").click();
    else {
      if (back === "Back after a reload") { await page.reload(); await expect(page.locator(".open-note")).toBeVisible(); }
      await page.goBack();
    }
    await expect(page, back).toHaveURL(/\/notes$/);
    await expect(row, back).toBeFocused();
    expect(Math.abs((await top(page)) - before), back).toBeLessThan(2);
    await row.click();
    await expect(page.locator(".open-note")).toBeVisible();
  }
});

test("a search stays through a reload, before and after a note was opened", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/notes");
  const field = page.getByRole("searchbox");
  await field.fill("the");
  await expect.poll(() => page.evaluate(() => history.state?.notes?.query)).toBe("the");
  await page.reload();
  await expect(field).toHaveValue("the");
  await expect(found(page)).toHaveText(/ of 62$/);
  await rows(page).nth(3).getByRole("link").click();
  await expect(page.locator(".open-note")).toBeVisible();
  await page.goBack();
  await expect(field).toHaveValue("the");
  await page.reload();
  await expect(field).toHaveValue("the");
});

/** The boxes around it that a browser cannot break across two sheets: what is past the first sheet is lost there. */
const cutBy = (within: Locator) => within.evaluate((n) => {
  const boxes: string[] = [];
  for (let at = n.parentElement; at && at !== document.body; at = at.parentElement) {
    const style = getComputedStyle(at);
    if (style.overflowY !== "visible" || style.position === "absolute" || style.containerType === "size") boxes.push(at.className);
  }
  return boxes;
});

for (const [where, open] of [
  ["the app", (page: Page, hash: string) => page.goto(`./${hash}`)],
  ["a website", (page: Page, hash: string) => openPage(page, `<archie-viewer whole-page ${PUBLISHED} target="${hash}" style="height:100vh"></archie-viewer>`)],
] as const) test(`on paper Items has each item, and Narrative each section, in ${where}`, async ({ page }) => {
  await goOffline(page);
  for (const [hash, each] of [["#/screenshots/items", ".object"], ["#/voynich-reading", ".sections > li"]] as const) {
    await page.emulateMedia({ media: "screen" });
    await page.goto("about:blank");
    await open(page, hash);
    await expect(page.locator(each).first()).toBeVisible();
    await page.emulateMedia({ media: "print" });
    expect(await cutBy(page.locator(each).last()), hash).toEqual([]);
    const sheets = await page.pdf({ format: "A4" });
    expect(sheets.toString("latin1").match(/\/Type\s*\/Page\b/g)!.length, hash).toBeGreaterThan(1);
  }
});

test("on paper Notes and About are whole", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/notes");
  await expect(rows(page)).toHaveCount(62);
  const sheets = async () => (await page.pdf({ format: "A4" })).toString("latin1").match(/\/Type\s*\/Page\b/g)!.length;
  const many = await sheets();
  expect(many).toBeGreaterThan(5);
  await page.getByRole("searchbox").fill("no note has these words");
  await expect(rows(page)).toHaveCount(0);
  expect(await sheets()).toBe(1);
  await page.goto("./#/voynich/about");
  await page.locator(".about-page .summary").evaluate((el) => { el.textContent = "Long words. ".repeat(3000); });
  expect(await sheets()).toBeGreaterThan(3);
});

test("the list keeps its place through a reload and a visit to another page", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/screenshots/notes");
  await expect(rows(page)).toHaveCount(62);
  await list(page).evaluate((el) => { el.scrollTop = 2000; });
  await expect.poll(() => page.evaluate(() => history.state?.notes?.top)).toBe(2000);
  await page.reload();
  await expect(rows(page)).toHaveCount(62);
  await expect.poll(() => top(page)).toBe(2000);
  await link(page, "About").click();
  await expect(page.locator(".about-page")).toBeVisible();
  await page.goBack();
  await expect.poll(() => top(page)).toBe(2000);
});

test("an exhibit with one item: its notes and its facts have pages, and the item is between them", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-rosettes");
  await expect(page.locator(".reader")).toBeVisible();
  await expect(link(page, "Item")).toHaveAttribute("aria-current", "page");
  await link(page, "Notes").click();
  await expect(rows(page)).toHaveCount(6);
  await rows(page).nth(1).getByRole("link").click();
  await expect(page.locator(".open-note")).toBeVisible();
  await page.goBack();
  await expect(rows(page)).toHaveCount(6);
  await link(page, "Item").click();
  await expect(page.locator(".reader")).toBeVisible();
  await expect(page.locator(".object")).toHaveCount(0);
  await page.goBack();
  await expect(rows(page)).toHaveCount(6);
});

test("About tells the description, the credit and the facts", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich/about");
  const about = page.locator(".about-page");
  await expect(about.getByRole("heading", { level: 1 })).toHaveText("Pages of the Voynich Manuscript");
  await expect(about.locator(".summary")).toContainText("Eleven pages");
  await expect(about.locator(".credit")).toContainText("Beinecke");
  await expect(about.locator("dl .row")).toHaveCount(3);
});

for (const width of [701, 720, 800, 960, 961, 1440]) {
  test(`the words of a note have the most room in a list ${width} px wide`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await goOffline(page);
    await page.goto("./#/voynich/notes");
    const parts = await rows(page).first().evaluate((row) => [row, ...row.querySelectorAll(".words, .item")].map((el) => el.getBoundingClientRect().width));
    expect(parts[1]!).toBeGreaterThan(280);
    expect(parts[1]!).toBeGreaterThan(parts[2]!);
  });
}

for (const [width, height] of [[390, 844], [880, 430], [1440, 900]] as const) {
  test(`Notes and About fit ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await goOffline(page);
    for (const at of ["notes", "about"]) {
      await page.goto(`./#/voynich/${at}`);
      await expect(page.locator(`.${at}-page`)).toBeVisible();
      expect(await page.locator(`.${at}-page`).evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    }
    await page.goto("./#/voynich/notes");
    const first = (await rows(page).first().boundingBox())!;
    expect(first.y + first.height, "the first note is on the screen").toBeLessThan(height / 2);
  });
}

test("the words of the search button keep the space between them", async ({ page }) => {
  await page.goto("./#/voynich-reading");
  const button = page.getByRole("button", { name: "Search notes" });
  await expect(button).toBeVisible();
  const space = await button.evaluate((el) => {
    const range = document.createRange(), words = el.querySelector("span")!.firstChild!;
    range.selectNodeContents(el.firstChild!);
    const end = range.getBoundingClientRect().right;
    range.setStart(words, words.textContent!.search(/\S/));
    range.setEnd(words, words.textContent!.length);
    return range.getBoundingClientRect().left - end;
  });
  expect(space).toBeGreaterThan(2);
});
