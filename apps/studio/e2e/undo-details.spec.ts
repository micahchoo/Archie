// Every change to the details of media, exhibits and the library has one Undo: a spreadsheet, the rights of many,
// and a field that somebody typed in.
import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { expectStored, readStored } from "./stored-text.js";
import { backToLibrary, openAbout } from "./exhibit-pages.js";

const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const plates = (page: Page) => page.locator("[data-plate-id]");
const names = (page: Page) => plates(page).evaluateAll((all) => all.map((p) => p.getAttribute("title")!));
const toOverview = (page: Page) => page.getByRole("link", { name: /^Items/ }).click();
const drawer = (page: Page, name: string) => page.getByRole("dialog", { name });
const credit = (page: Page) => page.getByRole("textbox", { name: "Attribution / credit" });

/** The stored details of every item of the open exhibit, without the fields that hold nothing. */
const stored = (page: Page) => readStored(() => page.evaluate(async () => {
  const slug = location.hash.split("/")[1];
  const meta = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta();
  return meta.exhibits.find((e: any) => e.slug === slug).objects
    .map(({ label, summary, rights, requiredStatement, metadata }: any) => ({ label, summary, rights, requiredStatement, metadata }));
}));

async function openDetails(page: Page, title: string) {
  await page.getByRole("button", { name: `Details — ${title}`, exact: true }).click();
}

test("one Undo takes back a spreadsheet that went to the wrong fields", async ({ page }) => {
  await openLocalArticle(page);
  await toOverview(page);
  const before = await names(page);
  const were = await stored(page);
  const ids = await plates(page).evaluateAll((all) => all.map((p) => p.getAttribute("data-plate-id")));
  await page.getByRole("button", { name: "Add media" }).click();
  await page.getByRole("button", { name: "Import metadata…" }).click();
  const dialog = drawer(page, "Import metadata");
  await dialog.locator("input[type=file]").setInputFiles({ name: "catalogue.csv", mimeType: "text/csv",
    buffer: Buffer.from(`archie_id,Title,Creator\n${ids.map((id, i) => `${id},Wrong ${i + 1},A. Curator`).join("\n")}\n`) });
  await dialog.getByRole("button", { name: "Import 5 items" }).click();
  await expect(page.getByText("Updated 5 items from your spreadsheet.")).toBeVisible();
  await expect.poll(() => names(page)).toEqual(["Wrong 1", "Wrong 2", "Wrong 3", "Wrong 4", "Wrong 5"]);
  await expectStored(page, "A. Curator");

  await undo(page).click();
  await expect.poll(() => names(page)).toEqual(before);
  await expect(page.locator(`[data-plate-id="${ids[0]}"]`)).toBeFocused();
  await expect(undo(page)).toHaveCount(0);
  await expect.poll(() => stored(page)).toEqual(were);
});

test("all selected items get one credit, and Undo gives each item its own again", async ({ page }) => {
  await openLocalArticle(page);
  await toOverview(page);
  const [first] = await names(page);
  await openDetails(page, first!);
  await credit(page).fill("Held by the abbey");
  await page.getByRole("button", { name: "Close" }).click();
  await expectStored(page, "Held by the abbey");
  const were = await stored(page);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: "Select all (5)" }).click();
  await expect(page.getByText("5 selected")).toBeVisible();
  await page.getByRole("button", { name: "More for the selected items" }).click();
  await page.getByRole("menuitem", { name: "Rights…" }).click();
  const dialog = drawer(page, "Rights — 5 items");
  await dialog.getByRole("checkbox", { name: "Change licence" }).check();
  await dialog.getByRole("combobox", { name: /Licence/ }).selectOption({ label: "CC BY 4.0" });
  await dialog.getByRole("checkbox", { name: "Change attribution" }).check();
  await dialog.getByPlaceholder(/credit/i).fill("Harbour Archive");
  await dialog.getByRole("button", { name: "Apply to 5 items" }).click();
  await expect(page.getByText("Changed the licence and credit of 5 items.")).toBeVisible();
  await expect.poll(async () => (await stored(page)).map((o: any) => o.requiredStatement?.value)).toEqual(Array(5).fill("Harbour Archive"));

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => stored(page)).toEqual(were);
  await expect(undo(page)).toHaveCount(0); // the act before it is for the key only
  await page.keyboard.press("ControlOrMeta+z");
  await openDetails(page, first!);
  await expect(credit(page)).toHaveValue("");
});

test("in the editor each field comes back on its own, and the line does not move what is being clicked", async ({ page }) => {
  await openLocalArticle(page);
  const description = page.getByRole("textbox", { name: "Description" });
  const name = page.getByRole("textbox", { name: "Item name" });
  const old = await name.inputValue();
  await description.fill("A first text");
  await description.press("Tab");
  await expect(page.getByText(`Changed the description of “${old}”.`)).toBeVisible();
  await page.getByRole("button", { name: "Dismiss" }).click();
  await description.pressSequentially(" and more");
  await expect(undo(page)).toHaveCount(0); // not while somebody types
  // The line must not take away the click that ended the typing.
  await page.getByText("Import notes…").click();
  await expect(page.getByRole("button", { name: "From an annotation file" })).toBeVisible();
  await expect(undo(page)).toBeVisible();
  await name.fill("A new name");
  await name.press("Enter");
  await expect(page.getByText(`Changed the title of “${old}”.`)).toBeVisible();

  await page.keyboard.press("ControlOrMeta+z");
  await expect(name).toHaveValue(old);
  await expect(description).toHaveValue("A first text and more");
  await expect(undo(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(description).toHaveValue("A first text");
  await expect(undo(page)).toHaveCount(0);

  // A field that ends as it began is no change.
  await description.fill("Something else");
  await description.fill("A first text");
  await description.press("Tab");
  await expect(undo(page)).toHaveCount(0);
});

// The line pushes the tools down, so it must not come between the press and the click. A finger sends its mouse
// events after it is lifted, so both ways are tried.
for (const how of ["click", "tap"] as const) {
  test.describe(`with a ${how}`, () => {
    test.use({ hasTouch: how === "tap" });
    for (const field of ["Item name", "Description"]) {
      test(`a ${how} on a note tool right after typing in “${field}” makes the note`, async ({ page }) => {
        await openLocalArticle(page);
        await page.getByRole("textbox", { name: field }).fill("Harbour, 1948");
        await page.getByRole("button", { name: /Whole image/ })[how]();
        await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toBeVisible();
        await expect(page.getByRole("button", { name: "Undo note change" })).toBeVisible();
        await expect(undo(page)).toHaveCount(0); // the note is newer than the words
      });
    }
  });
}

test("in the library: the rights of many exhibits, and the details of one", async ({ page }) => {
  await openLocalArticle(page);
  await toOverview(page);
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  const card = page.locator("main > .grid [data-exhibit]");
  const title = (await card.locator(".title").textContent())!;
  await openAbout(page, title);
  const field = page.getByRole("textbox", { name: "Title" });
  await field.fill("Renamed");
  await page.keyboard.press("Tab");
  await expect(page.getByText(`Changed the title of “${title}”.`)).toBeVisible();
  await undo(page).click();
  await expect(field).toHaveValue(title);
  await field.fill("Renamed");
  await backToLibrary(page);
  await expect(page.getByText(`Changed the title of “${title}”.`)).toBeVisible();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^Select all/ }).click();
  await page.getByRole("button", { name: "Rights…" }).click();
  const dialog = drawer(page, "Rights — 1 exhibit");
  await dialog.getByRole("checkbox", { name: "Change attribution" }).check();
  await dialog.getByPlaceholder(/credit/i).fill("Shared credit");
  await dialog.getByRole("button", { name: /Apply/ }).click();
  await expect(page.getByText("Changed the credit of “Renamed”.")).toBeVisible();

  await undo(page).click();
  await expect(undo(page)).toHaveCount(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(card.locator(".title")).toHaveText(title);
  await expect(undo(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Done", exact: true }).click(); // while cards are chosen, a press does not open one
  await openAbout(page, title);
  await expect(credit(page)).toHaveValue("");
});
