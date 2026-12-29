// Bulk metadata import (Archie-3754) — the drive, because the two things this slice can get wrong are
// both invisible to every static gate:
//
//   1. PROP WIRING. `onimportmetadata` crosses a component boundary. A prop can be typed and not
//      destructured, and svelte-check reports 0 errors / 0 warnings while the control never renders
//      (.claude/rules/two-typescript-compilers.md; it happened to EmptyHall's `oncancel`). The only thing that
//      catches it is asserting the control exists in a driven browser.
//   2. WHAT THE DIALOG ACTUALLY SHOWS. The planner's suite proves the plan; it says nothing about
//      whether the mapping step and the preview reach the DOM.
//
// The exact patch shape is pinned by metadata-import.test.ts; here one title is followed through import and reload.
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { cpSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chooseFiles } from "./from-computer.js";
import { backToLibrary } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";
import { expectStored } from "./stored-text.js";

async function openOverview(page: Page) {
  await page.goto("/studio/");
  // Same library-card locator navigation.spec.ts uses — one screen marker, not a guess.
  const card = page.locator("button.card").filter({ hasText: "The Rosettes" });
  await expect(card).toBeVisible();
  await card.click();
  // The Overview-mode toggle group is the overview's own marker (navigation.spec.ts).
  await expect(page.getByRole("combobox", { name: "View items as" })).toBeVisible();
}

test.describe("bulk metadata import", () => {
  test("a spreadsheet drives the mapping step and the preview", async ({ page }) => {
    await openOverview(page);
    await page.getByRole("button", { name: "Add media" }).click();
    await page.getByRole("button", { name: "Import metadata…" }).click();
    const dialog = page.getByRole("dialog", { name: "Import metadata" });
    await expect(dialog.getByText("nothing is written until you choose Import")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /^Import$/ })).toBeDisabled(); // nothing is mapped yet

    // The sheet matches on `archie_id`, so read a real object id out of the running app rather than
    // hardcoding a fixture value a seed change would silently invalidate.
    const firstPlate = (await page.locator("[data-plate-id]").first().getAttribute("data-plate-id")) ?? "";
    expect(firstPlate, "the overview rendered no plates — this test needs a seeded exhibit").not.toBe("");

    await dialog.locator("input[type=file]").setInputFiles({
      name: "catalogue.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("archie_id,Object Title,Creator\n" + `${firstPlate},A Catalogued Plate,A. Curator\n`),
    });

    // The mapping step reached the DOM with its guesses in place.
    await expect(dialog.getByText("Your columns")).toBeVisible();
    await expect(dialog.getByRole("row", { name: /Object Title/ })).toBeVisible();

    // The preview names the field in the words the object's own editor uses, and offers the commit.
    // Scoped to the PREVIEW table: the mapping step shows the same string in its "First row" column, and
    // an unscoped match would pass on the mapping table alone — proving nothing about the preview.
    await expect(dialog.locator("table.preview").getByRole("cell", { name: "A Catalogued Plate" })).toBeVisible();
    await expect(dialog.locator("table.preview").getByRole("cell", { name: "Title" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Import 1 item" })).toBeEnabled();
    await dialog.getByRole("button", { name: "Import 1 item" }).click();
    await expect(dialog).toBeHidden();
    await expectStored(page, "A Catalogued Plate");
    await page.reload();
    await expect(page.getByRole("combobox", { name: "View items as" })).toBeVisible();
    await expect(page.locator('button.plate[title="A Catalogued Plate"]')).toBeVisible({ timeout: 15_000 });
  });
});

test.describe("the list, however a person has it", () => {
  const shot = async (page: Page, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` }); };
  const real = (name: string) => resolve(import.meta.dirname, "title-list", name);
  const updated = (page: Page) => expect(page.getByText("Updated 4 items from your spreadsheet.")).toBeVisible();
  async function openDialog(page: Page) {
    await openLocalArticle(page);
    await page.getByRole("link", { name: /^Items/ }).click();
    await page.getByRole("button", { name: "Add media" }).first().click();
    await page.getByRole("button", { name: "Import metadata…" }).click();
    return page.getByRole("dialog", { name: "Import metadata" });
  }
  /** Ctrl+V with what another program put on the clipboard. */
  const paste = (page: Page, html: string, text: string) => page.evaluate(([html, text]) => {
    const data = new DataTransfer();
    if (html) data.setData("text/html", html);
    data.setData("text/plain", text!);
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  }, [html, text]);

  test("an Excel file: its dates and numbers are stored as they were shown", async ({ page }) => {
    const dialog = await openDialog(page);
    await expect(dialog.getByText("Excel (.xlsx) or CSV.")).toBeVisible();
    await shot(page, "start");
    await dialog.locator("input[type=file]").setInputFiles(real("list.xlsx"));
    await expect(dialog.getByText("“list.xlsx”: 4 rows, 4 columns.")).toBeVisible();
    await expect(dialog.getByText("This is the first sheet, “Letters”.")).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Use another list" })).toBeFocused();
    await expect(dialog.locator("table.preview").getByRole("cell", { name: "05/03/1951", exact: true })).toBeVisible();
    await shot(page, "excel");
    await dialog.getByRole("button", { name: "Import 4 items" }).click();
    await updated(page);
    for (const stored of ["Baptême, “page 1”", "05/03/1951", "5. März 1951", "05/03/1851", "00123"]) await expectStored(page, stored);
  });

  test("the file names can be the Identifier too, when the person says so", async ({ page }) => {
    const dialog = await openDialog(page);
    await dialog.locator("input[type=file]").setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from("filename,Title\nTA-0257.tif,The quay\n") });
    const offer = dialog.getByRole("checkbox", { name: /^Use “filename” as the Identifier too\. Visitors see an Identifier/ }), field = dialog.getByLabel("Archie field for filename");
    await expect(offer).not.toBeChecked();
    await expect(field).toHaveValue("");
    await offer.check();
    await expect(field).toHaveValue("dcterms:identifier");
    await field.selectOption("");
    await expect(offer).not.toBeChecked();
  });

  test("several subjects of one item: the starter spreadsheet has them all, and a list with fewer says what goes", async ({ page }) => {
    const dialog = await openDialog(page);
    const take = (csv: string) => dialog.locator("input[type=file]").setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    const starter = async () => {
      const [file] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: /starter spreadsheet/ }).click()]);
      return readFile((await file.path())!, "utf8");
    };
    const again = async () => {
      await page.getByRole("button", { name: "Add media" }).first().click();
      await page.getByRole("button", { name: "Import metadata…" }).click();
    };
    const id = (await starter()).split("\n")[1]!.split(",")[0]!;
    await take(`archie_id,subject\n${id},harbour | boats | rain\n`);
    await dialog.getByRole("button", { name: "Import 1 item" }).click();
    await expectStored(page, "boats");
    await again();
    const list = await starter();
    expect(list).toContain("harbour | boats | rain");
    await take(list);
    await expect(dialog.getByLabel("What to match on")).toHaveValue("archieId");
    await expect(dialog.getByText(/^0 to update/)).toBeVisible();
    await dialog.getByRole("button", { name: "Use another list" }).click();
    await take(list.replace("harbour | boats | rain", "harbour"));
    await expect(dialog.getByText("Removes 2 values from 1 item")).toBeInViewport({ ratio: 1 }); // without a scroll, as the button is
    await expect(dialog.locator("table.preview").getByRole("cell", { name: "harbour Removes 2" })).toBeVisible();
    await shot(page, "fewer");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dialog.getByText("Removes 2 values from 1 item")).toBeInViewport({ ratio: 1 });
    await shot(page, "fewer-390");
  });

  test("a list of the whole archive: only the rows of this exhibit are used, and tags with ; are apart", async ({ page }) => {
    const dialog = await openDialog(page);
    const take = (csv: string) => dialog.locator("input[type=file]").setInputFiles({ name: "whole-parish.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    const list = (folder: string) => `${folder},File name,Title,Date taken,Keywords\n1922,herbal.png,First Communion,1922,communion; people\nVoynich,herbal.png,The herbal page,1961,plants; people; winter\n1979,script.png,The fair,1979,fair\n`;
    await take(list("Folder"));
    await expect(dialog.getByText("Used the 1 row whose Folder is “Voynich”.")).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText("Left out 2 rows: they are about other exhibits or folders.")).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText(/^1 to update · 0 already match · 2 left out/)).toBeVisible();
    await expect(dialog.getByText("“plants; people; winter” becomes 3 tags.")).toBeVisible();
    await expect(dialog.locator(".values > span")).toHaveText(["plants", "people", "winter"]);
    await expect(dialog.locator("table.preview").getByRole("cell", { name: "1961", exact: true })).toBeVisible();
    await expect(dialog.locator("table.mapping").getByRole("row", { name: /^Title/ })).toContainText("The herbal page"); // the first row that is used
    await shot(page, "whole");
    await dialog.getByLabel("Tags in one cell are separated by").selectOption("");
    await expect(dialog.locator("table.preview").getByRole("cell", { name: "plants; people; winter" })).toBeVisible();
    await dialog.getByLabel("Tags in one cell are separated by").selectOption(";");

    await dialog.getByRole("button", { name: "Use another list" }).click();
    await take(list("Folder").replace("Voynich", "1961"));
    await dialog.getByRole("button", { name: "Use these rows all the same" }).click();
    await expect(dialog.getByText("Left out 2 rows: they are in the list more than once. No column says which rows are for “voynich”: add one with the name of the exhibit.")).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dialog.getByText(/^Left out 2 rows/)).toBeInViewport({ ratio: 1 });
    await shot(page, "twice-390");

    await dialog.getByRole("button", { name: "Use another list" }).click();
    await take(list("Folder"));
    await shot(page, "whole-390");
    await dialog.getByRole("button", { name: "Import 1 item" }).click();
    await expectStored(page, "The herbal page");
  });

  test("words that a person wrote: the window counts what it replaces, and shows those items first, each change if asked", async ({ page }) => {
    const dialog = await openDialog(page);
    const take = (csv: string) => dialog.locator("input[type=file]").setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
    await take("File name,Title,Description\nscript.png,My own title,My own words\n");
    await expect(dialog.getByText(/^Replaces the/)).toHaveCount(0); // its title was the file name
    await dialog.getByRole("button", { name: "Import 1 item" }).click();
    await expectStored(page, "My own title");
    await page.getByRole("button", { name: "Add media" }).first().click();
    await page.getByRole("button", { name: "Import metadata…" }).click();
    const lines = Array.from({ length: 8 }, (_, i) => `scan ${i}.png,x,y\n`).join("");
    await take(`File name,Title,Description\nherbal.png,The herb,A herb\nscript.png,Theirs,Their words\n${lines}`);
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      await expect(dialog.getByText("Replaces the title of 1 item and the description of 1 item.")).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByText("Left out 8 rows: they name no item.")).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByRole("button", { name: "Import 2 items" })).toBeInViewport({ ratio: 1 });
      await shot(page, `replaces-${width}`);
    }
    await expect(dialog.locator("table.preview tbody tr").first()).toContainText("My own title");
    await dialog.getByRole("button", { name: "See the rows left out" }).press("Enter");
    await expect(dialog.getByRole("heading", { name: "Left out: 8 rows" })).toBeFocused();
    await expect(dialog.locator(".skipped li")).toHaveCount(8);
    await expect(dialog.locator(".skipped li").first()).toBeInViewport({ ratio: 1 });
    await shot(page, "left-out-390");
    const [file] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Save these rows as a spreadsheet" }).click()]);
    const saved = await readFile((await file.path())!, "utf8");
    expect(saved.split("\n").slice(0, 2)).toEqual(["\uFEFFLine in your list,Why Archie left it out,File name,Title,Description", "4,no item matches “scan 0.png”,scan 0.png,x,y"]);
  });

  test("the library no longer offers an import that was taken back in the exhibit", async ({ page }) => {
    const dialog = await openDialog(page);
    const list = "File name,Title,Creator,Date,Description\nherbal.png,The herb,Ada,1931,A herb\nscript.png,The script,Ada,1932,A script\n";
    await dialog.locator("input[type=file]").setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from(list) });
    await dialog.getByRole("button", { name: "Import 2 items" }).click();
    const said = page.getByText(/^Updated 2 items from your spreadsheet/).filter({ visible: true });
    await expect(said.first()).toBeVisible();
    await expectStored(page, "The herb");
    await page.locator("[data-undo]").filter({ visible: true }).first().click();
    await expect(said).toHaveCount(0);
    await backToLibrary(page);
    await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
    await page.waitForTimeout(300);
    await expect(said).toHaveCount(0);
    await expect(page.locator("[data-undo]")).toHaveCount(0);
  });

  test("a list about another folder changes nothing until the person says that it is right", async ({ page }) => {
    const dialog = await openDialog(page);
    const take = (folder: string) => dialog.locator("input[type=file]").setInputFiles({ name: "other.csv", mimeType: "text/csv", buffer: Buffer.from(`Folder,File name,Title\n${folder},herbal.png,The herbal page\n`) });
    const said = dialog.getByText("This list is about “1922 First Communion”, not “voynich”.");
    const anyway = dialog.getByRole("button", { name: "Use these rows all the same" }), go = dialog.getByRole("button", { name: "Import 1 item" });
    await take("1922 First Communion");
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await page.setViewportSize({ width, height });
      for (const it of [said, anyway, go]) await expect(it).toBeInViewport({ ratio: 1 });
      await expect(go).toBeDisabled();
      await shot(page, `elsewhere-${width}`);
    }
    await anyway.press("Enter");
    await expect(said).toHaveCount(0);
    await expect(go).toBeFocused();
    await dialog.getByRole("button", { name: "Use another list" }).click();
    await take("1922 First Communion");
    await expect(go).toBeDisabled(); // the answer was for the other list
    await anyway.click();
    await page.keyboard.press("Enter");
    await expectStored(page, "The herbal page");
  });

  test("one exhibit from a folder of folders: the folder and the file name together say which item", async ({ page }, info) => {
    const folder = info.outputPath("archive");
    for (const box of ["1922", "1961"]) {
      mkdirSync(join(folder, box), { recursive: true });
      cpSync(resolve(process.cwd(), "public/voynich/script.jpg"), join(folder, box, "IMG_001.jpg"));
    }
    await page.goto("/studio/");
    await page.getByRole("button", { name: /New exhibit/ }).first().click();
    await page.getByText("From this computer", { exact: true }).click();
    await page.getByLabel("Choose a folder of media", { exact: true }).setInputFiles(folder);
    await page.getByText("One exhibit from everything").click();
    await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
    await expect(page.locator("main [data-plate-id]")).toHaveCount(2);
    await page.getByRole("button", { name: "Add media" }).first().click();
    await page.getByRole("button", { name: "Import metadata…" }).click();
    const dialog = page.getByRole("dialog", { name: "Import metadata" });
    await dialog.locator("input[type=file]").setInputFiles({ name: "all.csv", mimeType: "text/csv", buffer: Buffer.from("Folder,File name,Title\n1961,IMG_001.jpg,The choir\n1922,IMG_001.jpg,First Communion\n1979,IMG_001.jpg,The fair\n") });
    await expect(dialog.getByText("Matched on Folder and File name together.")).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByText("Left out 1 row: it is about another exhibit or folder.")).toBeVisible();
    await dialog.getByRole("button", { name: "Import 2 items" }).click();
    await expect(page.locator("main [data-plate-id]")).toContainText(["First Communion", "The choir"]);
  });

  test("a CSV with semicolons and Windows letters", async ({ page }) => {
    const dialog = await openDialog(page);
    await dialog.locator("input[type=file]").setInputFiles(real("semicolon-1252.csv"));
    await expect(dialog.locator("table.preview").getByRole("cell", { name: "Baptême, “page 1”" })).toBeVisible();
    await shot(page, "semicolon");
    await dialog.getByRole("button", { name: "Import 4 items" }).click();
    await updated(page);
  });

  test("a table from Word, pasted: a file that Archie cannot read says to do that", async ({ page }) => {
    const dialog = await openDialog(page);
    await dialog.locator("input[type=file]").setInputFiles({ name: "Titles and dates.docx", mimeType: "", buffer: Buffer.from("PK\x03\x04") });
    await expect(dialog.getByRole("alert")).toHaveText("“Titles and dates.docx” is a Word file, which Archie can't read. Open it in Word, copy the table and paste it here.");
    await shot(page, "word");
    await dialog.getByLabel(/Paste your table/).focus();
    await paste(page, "", "only some words");
    await expect(dialog.getByRole("alert")).toContainText("only one column");
    await paste(page, "<table><tr><td>File<td>Title<td>Date</tr><tr><td>herbal<td><p>The bell</p><p>and the roof</p><td>1851</tr></table>", "x");
    await expect(dialog.getByText("The table that you pasted: 1 row, 3 columns.")).toBeVisible();
    await dialog.getByRole("button", { name: "Use another list" }).click();
    await expect(dialog.getByLabel(/Paste your table/)).toBeFocused();
    await paste(page, "", "File\tTitle\tDate\nherbal\tThe bell\t1851");
    await dialog.getByRole("button", { name: "Import 1 item" }).click();
    await expectStored(page, "The bell");
  });
});

test("a row that only storage takes for a picture waits for a person, who sees both side by side", async ({ page }) => {
  const picture = await readFile("public/voynich/article.png"), names = ["Свадьба 1.png", "Дом [1].png"];
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, names.map((name) => ({ name, mimeType: "image/png", buffer: picture })));
  await page.getByRole("dialog").getByLabel(/title|name/i).first().fill("Archive");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expectStored(page, "Дом [1].png"); // the name of the file, which its place in storage does not have
  // The first one as an older Archie stored it: no name, and a title of the author.
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project"), file = await dir.getFileHandle("library.json");
    const list = JSON.parse(await (await file.getFile()).text()), item = list.exhibits.flatMap((e: any) => e.objects).find((o: any) => o.label === "Свадьба 1");
    delete item.fileName;
    item.label = "The wedding";
    const w = await file.createWritable(); await w.write(JSON.stringify(list)); await w.close();
  });
  await page.reload();
  await page.getByRole("button", { name: "Add media" }).first().click();
  await page.getByRole("button", { name: "Import metadata…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import metadata" });
  await dialog.locator("input[type=file]").setInputFiles({ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from("File name,Title\nПроцесс 1.png,The trial\nДом (1).png,Another house\nДом [1].png,The house\n") });
  await expect(dialog.getByRole("button", { name: "Import 1 item" })).toBeEnabled();
  const pair = dialog.locator("[data-unproven] tbody tr");
  await expect(pair).toHaveCount(1);
  await expect(pair).toContainText("Процесс 1.png");
  await expect(pair).toContainText("The wedding");
  await dialog.getByRole("button", { name: "Compare the row and the picture" }).click();
  await expect(pair.locator("img")).toBeVisible(); // it is read when it comes into view
  const take = dialog.getByRole("checkbox", { name: /^This row is about the picture beside it/ });
  await expect(take).not.toBeChecked();
  if (process.env.SHOT) for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    await dialog.getByRole("button", { name: "Compare the row and the picture" }).click();
    await page.screenshot({ path: `${process.env.SHOT}/unproven-${width}.png` });
  }
  await take.check();
  await dialog.getByRole("button", { name: "Import 2 items" }).click();
  await expect(dialog).toBeHidden();
  await expectStored(page, "The trial");
});
