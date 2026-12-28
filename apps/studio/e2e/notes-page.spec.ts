// The page of all notes of an exhibit: to find one and come back, and to do the same to several.
import { expect, test, type Page } from "@playwright/test";
import { COPY, goTo, keepExample, storedNotes, tabs, toPage } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";

test.setTimeout(60_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester")); // or the first note asks for a name
});

const list = (page: Page) => page.getByRole("list", { name: "Notes of this exhibit" });
const rows = (page: Page) => list(page).getByRole("button");
const search = (page: Page) => page.getByRole("searchbox", { name: "Search notes and tags" });
const itemsShown = (page: Page) => rows(page).locator(".item").evaluateAll((all) => all.map((i) => i.textContent!)); // also what is off the screen
const tray = (page: Page) => page.getByRole("group", { name: "Selected notes" });
const tagField = (page: Page) => tray(page).getByRole("textbox", { name: "Add a tag to the selected notes" });
async function pick(page: Page, ...at: number[]): Promise<string[]> {
  if (!await tray(page).count()) await page.getByRole("button", { name: "Select", exact: true }).click();
  const ids: string[] = [];
  for (const i of at) { await rows(page).nth(i).click(); ids.push((await rows(page).nth(i).getAttribute("data-note-id"))!); }
  return ids;
}
const stored = async (page: Page, ids: readonly string[]) => (await storedNotes(page)).filter((n) => ids.includes(n.id));

test("a word finds a note on any item, one press opens it there, and Back leads to its row", async ({ page }) => {
  await keepExample(page, "notes");
  const all = await rows(page).count();
  await expect(tabs(page).getByRole("link", { name: /^Notes/ })).toHaveText(`Notes ${all}`);
  await search(page).fill("opening leaf");
  await expect(rows(page)).toHaveCount(1);
  const row = rows(page).first(), text = await row.locator(".text").innerText(), item = await row.locator(".item").innerText();
  await row.click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/o/`));
  await expect(page.locator(".place .crumb")).toContainText(item);
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toHaveValue(new RegExp(text.slice(0, 16)));
  await page.goBack();
  await expect(search(page)).toHaveValue("opening leaf");
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toBeFocused();

  // From far down the list too, and by Archie's own way back.
  await search(page).fill("");
  const far = rows(page).nth(all - 12);
  await far.scrollIntoViewIfNeeded();
  const top = await list(page).evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(500);
  await far.click();
  await page.getByRole("button", { name: "Notes", exact: true }).click();
  await expect(far).toBeFocused();
  await expect(far).toBeInViewport();
  expect(Math.abs(await list(page).evaluate((el) => el.scrollTop) - top)).toBeLessThan(3);
});

test("a note that its item hides is shown when its row is pressed", async ({ page }) => {
  await keepExample(page, "notes");
  await page.getByRole("combobox", { name: "Show notes of" }).selectOption({ label: "③ Hoax reading" });
  const id = await rows(page).first().getAttribute("data-note-id");
  await rows(page).first().click();
  await page.getByRole("checkbox", { name: "Show Hoax reading notes" }).uncheck();
  await expect(page.locator(`.note-opt[data-note-id="${id}"]`)).toHaveCount(0);
  await page.goBack();
  await list(page).locator(`[data-note-id="${id}"]`).click();
  await expect(page.locator(`.note-opt[data-note-id="${id}"]`)).toHaveAttribute("aria-expanded", "true");
});

test("the list runs from the newest note or by item, and shows one reading or one item", async ({ page }) => {
  await keepExample(page, "notes");
  const newest = await rows(page).evaluateAll((all) => all.map((r) => (r as HTMLElement).dataset.noteId!));
  expect(newest).toEqual([...newest].sort().reverse());
  await page.getByRole("combobox", { name: "Sort notes" }).selectOption({ label: "In item order" });
  const runs = (await itemsShown(page)).filter((name, i, all) => name !== all[i - 1]);
  expect(new Set(runs).size).toBe(runs.length); // all notes of one item together
  await toPage(page, "Items");
  await expect(page.locator(".plate .lbl").first()).toBeVisible();
  const plates = await page.locator(".plate .lbl").evaluateAll((all) => all.map((p) => p.textContent!.trim()));
  await toPage(page, "Notes");
  expect(runs).toEqual(plates.filter((p) => runs.includes(p))); // and it is still sorted so

  await page.getByRole("combobox", { name: "Show notes of" }).selectOption({ label: "② Cipher reading" });
  const names = await rows(page).locator(".kind").evaluateAll((all) => all.map((k) => k.textContent!));
  expect(new Set(names.map((n) => n.replace(/\s+/g, " ").trim()))).toEqual(new Set(["② Cipher reading"]));
  await page.getByRole("combobox", { name: "Show notes on" }).selectOption({ label: runs[0]! });
  await search(page).fill("no note has this");
  await page.getByRole("button", { name: "Show all notes" }).click();
  await expect(rows(page)).toHaveCount(newest.length);

  await goTo(page, "voynich-rosettes/notes"); // what was looked for in one exhibit does not hide notes in another
  await expect(page.getByRole("heading", { level: 1, name: "The Rosettes" })).toBeVisible();
  await expect(search(page)).toHaveValue("");
});

test("several notes get a reading or a tag, or go, in one act that Undo takes back", async ({ page }) => {
  await keepExample(page, "notes");
  const before = await storedNotes(page);
  const ids = await pick(page, 0, 2, 3);
  const was = await stored(page, ids);

  await tray(page).getByRole("button", { name: "Move to a reading" }).click();
  await page.getByRole("menuitem", { name: /Cipher reading/ }).click();
  await expect.poll(async () => new Set((await stored(page, ids)).map((n) => n.reading)).size).toBe(1);
  await expect(page.getByText(/^Moved \d notes to “Cipher reading”\.$/)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => stored(page, ids)).toEqual(was);

  await tagField(page).fill("harbour");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored(page, ids)).every((n) => n.tags.includes("harbour"))).toBe(true);
  await expect(tagField(page)).toBeFocused();
  await expect(rows(page).first()).toContainText("#harbour");

  await tray(page).getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await storedNotes(page)).length).toBe(before.length - 3);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeFocused();
  await page.keyboard.press("Control+z"); // the delete
  await expect.poll(async () => (await storedNotes(page)).length).toBe(before.length);
  await page.keyboard.press("Control+z"); // the tag
  await expect.poll(() => storedNotes(page)).toEqual(before);
  await page.reload();
  await expect(rows(page)).toHaveCount(before.length);
});

test("a filter takes hidden notes out of the selection, so Delete never removes one that is not on the screen", async ({ page }) => {
  await keepExample(page, "notes");
  const before = (await storedNotes(page)).length;
  await pick(page, 0, 1, 2);
  await search(page).fill(await rows(page).nth(1).locator(".text").innerText().then((t) => t.slice(0, 30)));
  await expect(rows(page)).toHaveCount(1);
  await expect(tray(page)).toContainText("1 selected");
  await tray(page).getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await storedNotes(page)).length).toBe(before - 1);
});

// The tag is the one text on this page that is stored. It is given when the author leaves the field, so a page that
// changes under it must ask for it first (typed-text.ts).
test.describe("a tag that is still being typed is on the notes that were selected, and on no other", () => {
  async function typeTag(page: Page): Promise<string[]> {
    await keepExample(page, "notes");
    const ids = await pick(page, 1, 4);
    await tagField(page).click();
    await page.keyboard.type("halftyped");
    await expect(tagField(page)).toBeFocused();
    return ids;
  }
  const tagged = async (page: Page) => (await storedNotes(page)).filter((n) => n.tags.includes("halftyped")).map((n) => n.id).sort();

  for (const [to, leave] of [
    ["another page of the exhibit", (page: Page) => goTo(page, `${COPY}/about`)],
    ["another exhibit", (page: Page) => goTo(page, "voynich-rosettes/notes")],
    ["the library", (page: Page) => goTo(page, "")],
    ["where Back leads", (page: Page) => page.goBack()],
    ["a reload", (page: Page) => page.reload()],
  ] as const) {
    test(`when the author goes to ${to}`, async ({ page }) => {
      const ids = await typeTag(page);
      await leave(page);
      await expect.poll(() => tagged(page)).toEqual([...ids].sort());
      await goTo(page, `${COPY}/notes`);
      await expect(list(page).getByText("#halftyped")).toHaveCount(2);
    });
  }
  test("when another tab takes over", async ({ page: a, context }) => {
    const ids = await typeTag(a);
    const b = await context.newPage();
    await b.goto(a.url());
    await b.getByRole("button", { name: "Take over editing" }).click();
    await expect(a.getByRole("button", { name: "Take over editing" })).toBeVisible();
    await a.close();
    await b.reload(); // at the latest, the next start stores it
    await expect.poll(() => tagged(b)).toEqual([...ids].sort());
  });
});

test("an example shows its four pages to read, and a copy opens on the page where it was asked for", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading/notes");
  await expect(tabs(page).getByRole("link")).toHaveText([/^Items \d+$/, /^Notes \d+$/, /^Narrative \d+$/, "About"]);
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/notes$`));
  await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible();
});

test("an exhibit without notes says how to write one; with one note there is nothing to search", async ({ page }) => {
  await openLocalArticle(page);
  const item = page.url();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await toPage(page, "Notes");
  await page.getByRole("link", { name: "Open an item to write the first note" }).click();
  await expect(page.getByRole("group", { name: "Media items — reading order" })).toBeVisible();
  await page.goto(item);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("The only one");
  await goTo(page, `${new URL(item).hash.split("/")[1]}/notes`);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("The only one");
  await expect(search(page)).toHaveCount(0);
});

test("on a phone the header is one row, the list starts near the top, and Back finds the row", async ({ page }) => {
  await keepExample(page, "notes");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const links = await tabs(page).getByRole("link").evaluateAll((all) => all.map((a) => a.getBoundingClientRect()).map((r) => [r.top, r.right]));
  expect(new Set(links.map(([top]) => top)).size).toBe(1);
  expect(Math.max(...links.map(([, right]) => right!))).toBeLessThanOrEqual(390);
  expect((await rows(page).first().boundingBox())!.y).toBeLessThan(844 / 4);
  const far = rows(page).nth(30);
  await far.scrollIntoViewIfNeeded();
  await far.click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/o/`));
  await page.goBack();
  await expect(far).toBeFocused();
  await expect(far).toBeInViewport();
});
