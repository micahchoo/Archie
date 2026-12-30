// Archie for a person who does not write with the letters a to z: the direction of the text, and an input method.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { COPY, goTo, keepExample, openExport, storedNotes, toPage } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";

test.setTimeout(60_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester")); // or the first note asks for a name
});

const direction = (at: Locator) => at.evaluate((el) => getComputedStyle(el).direction);
const ARABIC = "الباب الأول!";
/** Types it, leaves the field, and says which way the text ran while it was typed. */
async function write(field: Locator, text: string): Promise<string> {
  await field.fill(text);
  const ran = await direction(field);
  await field.press("Tab");
  return ran;
}
const editor = (page: Page) => page.locator(".note-editor-region");

test("Arabic text runs from the right in each field and list, and Latin text from the left", async ({ page }) => {
  await keepExample(page, "about");
  const title = page.getByRole("textbox", { name: "Title", exact: true });
  expect(await write(title, "A book!")).toBe("ltr");
  await expect.poll(() => direction(page.getByRole("heading", { level: 1 }))).toBe("ltr");
  expect(await write(title, ARABIC)).toBe("rtl");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(ARABIC);
  expect(await direction(page.getByRole("heading", { level: 1 }))).toBe("rtl");

  await toPage(page, "Narrative");
  expect(await write(page.getByRole("textbox", { name: "Title of section 1" }), ARABIC)).toBe("rtl");
  expect(await write(page.getByRole("textbox", { name: "Text of section 1" }), ARABIC)).toBe("rtl");
  await expect.poll(() => direction(page.getByRole("navigation", { name: /sections/i }).getByText(ARABIC))).toBe("rtl");

  await toPage(page, "Notes");
  await page.getByRole("list", { name: "Notes of this exhibit" }).getByRole("button").first().click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/o/`));
  expect(await write(page.getByRole("textbox", { name: "Item name" }), ARABIC)).toBe("rtl");
  expect(await write(editor(page).getByRole("textbox").first(), ARABIC)).toBe("rtl");
  await goTo(page, `${COPY}/notes`);
  const row = page.getByRole("list", { name: "Notes of this exhibit" }).getByRole("button").filter({ hasText: ARABIC }).first();
  expect(await direction(row.locator(".text"))).toBe("rtl");
  expect(await direction(row.locator(".item"))).toBe("rtl");
});

/** A key that the input method takes while a word is in composition: Chrome gives it the code 229. */
async function composingKey(page: Page, key: "Enter" | "Escape" | "Tab" | "ArrowDown"): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: key, windowsVirtualKeyCode: 229 });
  await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: key, windowsVirtualKeyCode: 229 });
  await cdp.detach();
}
async function compose(page: Page, text: string): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Input.imeSetComposition", { text, selectionStart: text.length, selectionEnd: text.length });
  await cdp.detach();
}

test("a key that belongs to a word in composition closes nothing and leaves no field", async ({ page }) => {
  await keepExample(page, "notes");
  await page.getByRole("list", { name: "Notes of this exhibit" }).getByRole("button").first().click();
  const text = editor(page).getByRole("textbox").first(), name = page.getByRole("textbox", { name: "Item name" });
  await text.focus();
  await compose(page, "かな");
  await composingKey(page, "Escape");
  await expect(text).toBeFocused();
  await page.keyboard.insertText("仮名");
  await expect(text).toHaveValue(/仮名/);

  await name.focus();
  await compose(page, "しゃしん");
  await composingKey(page, "Enter");
  await expect(name).toBeFocused();
  await page.keyboard.insertText("写真");
  await page.keyboard.press("Enter"); // and this one is for Archie
  await expect(name).not.toBeFocused();
  await expect(name).toHaveValue(/写真/);

  // The Enter that takes the word, as Safari sends it: after the end of the composition.
  await name.focus();
  await composingKey(page, "Enter");
  await expect(name).toBeFocused();
});

test("Escape for a word in composition keeps the outline that is being drawn, and the next Escape is for the outline", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: "Outline", exact: true }).click();
  const plate = (await page.locator(".canvas-plate").boundingBox())!, x = plate.x + plate.width / 2, y = plate.y + plate.height / 2;
  const line = page.locator(".a9s-rubberband polygon.a9s-inner");
  for (const [dx, dy] of [[-60, -60], [60, -60], [60, 20]] as const) { await page.mouse.click(x + dx, y + dy); await page.waitForTimeout(350); }
  await expect(line).toHaveCount(1);
  await page.getByRole("textbox", { name: "Item name" }).focus();
  await compose(page, "しゃしん");
  await composingKey(page, "Escape");
  await expect(line).toHaveCount(1);
  await page.keyboard.insertText("写真");
  await page.locator(".canvas-plate").evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.keyboard.press("Escape");
  await expect(line).toHaveCount(0);
});

test("the comma of an Arabic or a Japanese keyboard divides the tags of a note", async ({ page }) => {
  await keepExample(page, "notes");
  await page.getByRole("list", { name: "Notes of this exhibit" }).getByRole("button").first().click();
  const tags = page.getByRole("textbox", { name: "Tags (comma-separated)" });
  await tags.fill("خط، نسخ、写本");
  await tags.press("Tab");
  await expect.poll(async () => (await storedNotes(page)).some((n) => n.tags.join("|") === "خط|نسخ|写本")).toBe(true);
});

test("Escape in a search field clears the search, and only the next press leaves the page", async ({ page }) => {
  await keepExample(page, "notes");
  const field = page.getByRole("searchbox");
  for (const [place, isLeft] of [[`${COPY}/notes`, false], [COPY, true]] as const) { // the page of notes has no Escape of its own
    await goTo(page, place);
    await expect(field).toHaveCount(1);
    await expect(page).toHaveURL(new RegExp(`#/${place}$`));
    await field.fill("خط");
    await field.press("Escape");
    await expect(field).toHaveValue("");
    await expect(field).toBeFocused();
    await expect(page).toHaveURL(new RegExp(`#/${place}$`));
    await expect(page.locator("[data-row], [data-note-id]").first(), "all of them again").toBeVisible();
    await field.press("Escape");
    if (isLeft) await expect(page).not.toHaveURL(new RegExp(`#/${place}$`));
  }
  await goTo(page, "");
  await field.fill("خط");
  await field.press("Escape");
  await expect(field).toHaveValue("");
});

test("an address says at once which letters it takes, and a file has the address that the exhibit has now", async ({ page }) => {
  await keepExample(page, "about");
  const address = page.getByRole("textbox", { name: "Address", exact: true }), about = page.getByRole("main");
  await address.fill("مخطوطات");
  await expect(about.getByRole("alert").filter({ hasText: "Use the letters a to z, numbers and hyphens." })).toBeVisible();
  await expect(about).not.toContainText("will end with");
  await address.fill("Straße nach Łódź");
  await expect(about).toContainText("The web address will end with /strasse-nach-lodz/");
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(page).toHaveURL(/#\/strasse-nach-lodz\/about$/);
  await openExport(page);
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").locator('[data-export="single-file"]').click()]);
  expect(saved.suggestedFilename()).toBe("strasse-nach-lodz.html");
});
