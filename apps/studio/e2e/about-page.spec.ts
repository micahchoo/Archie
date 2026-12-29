// The facts of an exhibit, on a page of their own. Each field is typed in and not left: what moves the author away
// must take the text along. Read from the stored library, because the screen can show more than what is stored.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { COPY, goTo, keepExample, storedElsewhere, storedFacts, tabs, toPage } from "./exhibit-pages.js";
import { answerReplace } from "./replace-answer.js";
import { openLocalArticle } from "./local-article.js";

test.setTimeout(90_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; // a save is then a file
    localStorage.setItem("archie.displayName.v1", "Tester");
  });
});

const LICENSE = "http://creativecommons.org/publicdomain/zero/1.0/";
const box = (name: string) => (page: Page) => page.getByRole("textbox", { name, exact: true });
/** Each field, and where its text is stored. */
const FIELDS: Record<string, { field: (page: Page) => Locator | Promise<Locator>; at: (facts: any) => unknown }> = {
  title: { field: box("Title"), at: (f) => f.title },
  description: { field: box("Description"), at: (f) => f.summary },
  credit: { field: box("Attribution / credit"), at: (f) => f.requiredStatement?.value },
  "metadata value": { field: box("Creator"), at: (f) => f.metadata?.find((m: any) => m.property?.includes("creator"))?.value },
  "name of a metadata field": {
    field: async (page) => {
      const value = box("Creator")(page);
      if (!await value.inputValue()) await value.fill("A name"); // a field without a value is not stored
      await page.getByRole("button", { name: "More actions for Creator" }).click();
      await page.getByRole("menuitem", { name: /Rename field/ }).click();
      return page.getByRole("textbox", { name: "Field name" });
    },
    at: (f) => f.metadata?.find((m: any) => m.property?.includes("creator"))?.label,
  },
};
/** Type in a field and stay in it. */
async function typeIn(page: Page, name: string): Promise<string> {
  const field = await FIELDS[name]!.field(page), text = `half-typed ${name}`;
  await field.fill("");
  await field.pressSequentially(text);
  await expect(field).toBeFocused();
  return text;
}
async function expectOnlyThere(page: Page, name: string, text: string): Promise<void> {
  await expect.poll(async () => FIELDS[name]!.at(await storedFacts(page)), { message: name }).toBe(text);
  const { [name]: _, ...others } = FIELDS, facts = await storedFacts(page);
  expect(Object.values(others).map((o) => o.at(facts))).not.toContain(text);
  expect(await storedElsewhere(page)).not.toContain(text);
}

test.describe("text in a field that has the focus is stored where it was typed", () => {
  for (const [to, leave] of [
    ["another page of the exhibit", (page: Page) => goTo(page, `${COPY}/narrative`)],
    ["another exhibit", (page: Page) => goTo(page, "voynich-rosettes/about")],
    ["the library", (page: Page) => goTo(page, "")],
    ["where Back leads", (page: Page) => page.goBack()],
    ["a reload", (page: Page) => page.reload()],
  ] as const) {
    test(`when the author goes to ${to}`, async ({ page }) => {
      await keepExample(page, "about");
      for (const name of Object.keys(FIELDS)) {
        if (to === "where Back leads") { await toPage(page, "Items"); await toPage(page, "About"); }
        const text = await typeIn(page, name);
        await leave(page);
        await expectOnlyThere(page, name, text);
        await goTo(page, `${COPY}/about`);
        await expect(tabs(page).getByRole("link", { name: "About" })).toHaveAttribute("aria-current", "page");
        await expect(box("Title")(page)).toHaveValue(/half-typed title/);
      }
    });
  }

  for (const name of Object.keys(FIELDS)) {
    test(`when another tab takes over: ${name}`, async ({ page: a, context }) => {
      await keepExample(a, "about");
      const b = await context.newPage();
      await b.goto(a.url());
      const text = await typeIn(a, name);
      await b.getByRole("button", { name: "Take over editing" }).click();
      await expect(a.getByRole("button", { name: "Take over editing" })).toBeVisible();
      await expect(box("Title")(a)).toBeDisabled();
      await a.close();
      await b.reload(); // at the latest, the next start stores it
      await expectOnlyThere(b, name, text);
    });
  }

  for (const name of ["title", "credit", "name of a metadata field"]) {
    test(`and not in a library that takes the place of this one: ${name}`, async ({ page }, info) => {
      await page.addInitScript(() => { // while `hold` is a promise, every write waits for it
        const createWritable = FileSystemFileHandle.prototype.createWritable;
        FileSystemFileHandle.prototype.createWritable = async function (...args) { await (window as any).hold; return createWritable.apply(this, args); };
      });
      await openLocalArticle(page);
      const slug = new URL(page.url()).hash.split("/")[1]!;
      await goTo(page, `${slug}/about`);
      await box("Description")(page).fill("The saved one");
      await box("Creator")(page).fill("A name");
      await expect.poll(async () => (await storedFacts(page, slug)).metadata?.length).toBe(1);
      const saved = await storedFacts(page, slug);
      await page.keyboard.press("Control+s");
      const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
      const zip = info.outputPath("library.archie.zip");
      await file.saveAs(zip);
      await page.evaluate(() => { const w = window as any; w.hold = new Promise<void>((resolve) => { w.release = resolve; }); });
      await page.locator('input[type="file"][accept=".zip,application/zip"]').setInputFiles(zip);
      await answerReplace(page);
      await typeIn(page, name);
      await page.evaluate(() => (window as any).release());
      await expect(page.locator("button.card")).toHaveCount(1); // the new library
      await goTo(page, `${slug}/about`);
      await box("Description")(page).fill("After it"); // stored after anything that the old text could still do
      await expect.poll(async () => (await storedFacts(page, slug)).summary).toBe("After it");
      const { id: _, cover: __, ...now } = await storedFacts(page, slug); // the file names these in its own way
      expect(now).toEqual({ ...saved, id: undefined, cover: undefined, summary: "After it" });
    });
  }
});

test("text typed in one exhibit does not land in its copy when Back leaves for the copy", async ({ page }) => {
  await keepExample(page, "about");
  await box("Title")(page).fill("The first copy");
  await goTo(page, "voynich-reading/about");
  await expect(box("Title")(page)).toBeDisabled(); // an example keeps nothing, so it takes nothing
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(/voynich-reading-copy-2\/about$/);
  await goTo(page, `${COPY}/about`);
  await expect(box("Title")(page)).toHaveValue("The first copy");
  await goTo(page, "voynich-reading-copy-2/about");
  await expect(box("Title")(page)).not.toHaveValue("The first copy");
  await typeIn(page, "description");
  await page.goBack();
  await expect(box("Title")(page)).toHaveValue("The first copy");
  await expect.poll(async () => (await storedFacts(page, "voynich-reading-copy-2")).summary).toBe("half-typed description");
  expect((await storedFacts(page)).summary).toMatch(/^A walk in six steps/); // the example's own
});

test("the license, the gallery and Undo work in place, and there is no dialog", async ({ page }) => {
  await keepExample(page, "about");
  const before = await storedFacts(page);
  await page.getByRole("combobox", { name: "Licence" }).selectOption(LICENSE);
  await expect.poll(async () => (await storedFacts(page)).rights).toBe(LICENSE);
  await page.getByRole("checkbox", { name: /^Hide this exhibit/ }).check();
  await expect.poll(async () => (await storedFacts(page)).unlisted).toBe(true);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(tabs(page).getByRole("link", { name: "About" })).toBeFocused();
  await page.keyboard.press("Control+z"); // the license
  await expect.poll(async () => { const { unlisted, ...f } = await storedFacts(page); return [!!unlisted, f]; }).toEqual([false, before]);
  await box("Title")(page).fill("Renamed");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Renamed");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(before.title);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a change that is stored on the way to another exhibit is not offered there, and in the library it can be taken back", async ({ page }) => {
  await keepExample(page, "about");
  const { title } = await storedFacts(page);
  await box("Title")(page).fill("Renamed");
  await expect(box("Title")(page)).toBeFocused();
  await goTo(page, "voynich-rosettes/about");
  await expect(page.getByRole("heading", { level: 1, name: "The Rosettes" })).toBeVisible();
  await expect(box("Title")(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await storedFacts(page)).title).toBe("Renamed");
  await page.waitForTimeout(700); // the title is stored after a delay, so a wrong Undo would come now
  expect((await storedFacts(page)).title).toBe("Renamed");

  await page.getByRole("button", { name: /Exhibits/ }).click();
  await expect(page.getByText(`Changed the title of “${title}”.`)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await storedFacts(page)).title).toBe(title);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
});

test("the details of an item that are stored on the way out are not offered in the next exhibit", async ({ page }) => {
  await keepExample(page, "about");
  await goTo(page, COPY);
  await page.locator("[data-plate-id]").first().click();
  await page.getByRole("textbox", { name: "Description" }).fill("Of this item");
  await goTo(page, "voynich-rosettes/about");
  await expect(page.getByRole("heading", { level: 1, name: "The Rosettes" })).toBeVisible();
  await expect(box("Title")(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
});

test("Back from the page leads to the card of the exhibit", async ({ page }) => {
  await keepExample(page, "about");
  await page.getByRole("button", { name: /Exhibits/ }).click();
  await page.locator(`[data-exhibit="${COPY}"]`).click();
  await toPage(page, "About");
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/about$`));
  await expect(box("Title")(page)).toBeEnabled();
  await page.getByRole("button", { name: /Exhibits/ }).click();
  await expect(page.locator(`[data-exhibit="${COPY}"]`)).toBeFocused();
});

test("an example shows its facts to read, and offers a copy", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading/about");
  await expect(box("Title")(page)).toBeDisabled();
  await expect(page.getByRole("button", { name: "Delete exhibit…" })).toHaveCount(0);
  await expect(page.getByText(/take over editing/)).toHaveCount(0);
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/about$`));
  await expect(box("Title")(page)).toBeEnabled();
});

test("on a phone the header is one row and the form fits", async ({ page }) => {
  await keepExample(page, "about");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect.poll(async () => (await box("Title")(page).boundingBox())!.y).toBeLessThan(844 / 4); // the header changes a moment after the window
});

test("Delete is the last thing on the page, at every width", async ({ page }) => {
  await keepExample(page, "about");
  for (const width of [1440, 800, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const [last, others] = await page.locator("main").evaluate((main) => {
      const all = [...main.querySelectorAll("button, input, textarea, select")].filter((c) => c.checkVisibility());
      const end = all.at(-1)!, top = end.getBoundingClientRect().top;
      return [end.textContent!.trim(), all.slice(0, -1).filter((c) => c.getBoundingClientRect().bottom > top).length] as const;
    });
    expect([last, others], `at ${width} px`).toEqual(["Delete exhibit…", 0]);
  }
});

test("at 320 px no page of an exhibit scrolls sideways", async ({ page }) => {
  await keepExample(page, "about");
  await page.setViewportSize({ width: 320, height: 640 });
  for (const name of ["About", "Items", "Notes", "Narrative"] as const) {
    await toPage(page, name);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), name).toBe(320);
    const links = await tabs(page).getByRole("link").evaluateAll((all) => all.map((a) => a.getBoundingClientRect()).map((r) => [r.left, r.right]).flat());
    expect(Math.min(...links)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...links)).toBeLessThanOrEqual(320);
  }
});
