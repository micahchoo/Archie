// "Export…" beside the title of one exhibit: that exhibit goes, and the window says so before anything is made. A tester
// sent a whole library to a colleague this way. The files are looked through in export-one.test.ts.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { openExport } from "./exhibit-pages.js";
import { openOwnedMap } from "./owned-map.js";

const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
async function newExhibit(page: Page, title: string, item: string) {
  await page.goto("/studio/#/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: `${item}.png`, mimeType: "image/png", buffer: png }]);
  const name = page.getByRole("dialog").getByRole("textbox", { name: /title|name/i }).first();
  await name.fill(title);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page).toHaveURL(/#\/.+/);
  await expect(page.getByRole("button", { name: new RegExp(item) }).first()).toBeVisible();
}

test("Export… beside an exhibit sends that exhibit, and the whole library only when it is chosen", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  await newExhibit(page, "Old cuttings", "mill");
  await newExhibit(page, "Letters to the baker", "envelope");
  await openExport(page);
  const dialog = page.getByRole("dialog"), whole = dialog.getByRole("radio", { name: "The whole library: 2 exhibits" });
  const save = async () => {
    const [saved] = await Promise.all([page.waitForEvent("download"), dialog.locator('[data-export="single-file"]').click()]);
    return { name: saved.suggestedFilename(), html: readFileSync((await saved.path())!, "utf8") };
  };
  await expect(dialog.getByRole("radio", { name: "This exhibit: Letters to the baker" })).toBeChecked();
  const one = await save();
  expect(one.name).toBe("letters-to-the-baker.html");
  expect(one.html).toContain("<title>Letters to the baker</title>");
  await expect(dialog).toContainText("It holds the exhibit “Letters to the baker”");
  await dialog.getByRole("button", { name: "Done" }).click();

  await openExport(page);
  await whole.check();
  await dialog.locator('[data-export="zip"]').click();
  await expect(dialog.getByRole("checkbox", { name: "Old cuttings" })).toBeChecked();
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(whole).toBeChecked();
  await dialog.getByRole("radio", { name: /^This exhibit/ }).check();
  await dialog.locator('[data-export="zip"]').click();
  await expect(dialog.getByRole("checkbox", { name: "Old cuttings" })).not.toBeChecked();
  await expect(dialog.getByRole("textbox", { name: /^File name/ })).toHaveValue("letters-to-the-baker");
  await page.keyboard.press("Escape");

  // From the library it is the library, and an exhibit can be chosen there.
  await page.goto("/studio/#/");
  await openExport(page);
  await expect(whole).toBeChecked();
  await dialog.getByRole("combobox", { name: "Exhibit" }).selectOption({ label: "Old cuttings" });
  await expect(dialog.getByRole("radio", { name: "One exhibit" })).toBeChecked();
  expect((await save()).name).toBe("old-cuttings.html");
});

test("an exhibit that is hidden from the public gallery is seen in a copy of it alone, and the window says when a first page is empty", async ({ page }, info) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  const hide = async () => {
    await page.getByRole("link", { name: "About" }).first().click();
    await page.getByRole("checkbox", { name: "Hide this exhibit from the public gallery" }).check();
  };
  const dialog = page.getByRole("dialog");
  /** What a visitor sees who opens the file. */
  const opened = async (name: string) => {
    const [saved] = await Promise.all([page.waitForEvent("download"), dialog.locator('[data-export="single-file"]').click()]);
    await saved.saveAs(info.outputPath(name));
    const visitor = await page.context().newPage();
    await visitor.goto(`file://${info.outputPath(name)}`);
    await expect(visitor.getByRole("main").first()).toBeVisible();
    await visitor.waitForTimeout(1000);
    await visitor.screenshot({ path: info.outputPath(`${name}.png`) });
    return visitor;
  };
  await newExhibit(page, "Letters to the baker", "envelope");
  await hide();
  await openExport(page); // the only exhibit is the library
  await expect(dialog).toContainText("The first page shows no exhibit, because “Letters to the baker” is hidden from the public gallery.");
  await dialog.screenshot({ path: info.outputPath("window.png") });
  const empty = await opened("whole.html");
  // The reader opens the only exhibit by itself, but not one that is hidden: that takes the direct link.
  await expect(empty.getByText("No exhibits published yet.")).toBeVisible();
  await expect(empty.getByText("Letters to the baker")).toHaveCount(0);
  await empty.goto(`${empty.url().split("#")[0]}#/letters-to-the-baker`);
  await empty.reload();
  await expect(empty.getByText("Letters to the baker").first()).toBeVisible();
  await page.keyboard.press("Escape");

  await newExhibit(page, "Old cuttings", "mill");
  await hide();
  await openExport(page);
  await expect(dialog.getByRole("radio", { name: "This exhibit: Old cuttings" })).toBeChecked();
  await expect(dialog).not.toContainText("The first page shows no exhibit");
  const one = await opened("one.html");
  await expect(one.getByText("Old cuttings").first()).toBeVisible();
  await expect(one.locator("a.card"), "it opens by itself").toHaveCount(0);
});

test("a map is named before the one file is made and after it, because the file does not show it", async ({ page, context }, info) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  await openOwnedMap(page);
  await openExport(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog.locator("[data-elsewhere]")).toContainText(/^2 items are on other servers, so no copy holds them: the picture “.*Rosettes foldout\)” and the map “Map note probe”\./);
  const [saved] = await Promise.all([page.waitForEvent("download"), dialog.locator('[data-export="single-file"]').click()]);
  await expect(dialog.locator("[data-not-in-copy]")).toHaveText(/^Not in this file: .* and the map “Map note probe”\. They are on other servers, and this file never shows them, also with internet\.$/);
  // The same words are true: the reader in the file asks no server, although there is internet.
  await saved.saveAs(info.outputPath("map.html"));
  const visitor = await context.newPage(), asked: string[] = [];
  visitor.on("request", (r) => { if (/^https?:/.test(r.url())) asked.push(r.url()); });
  await visitor.goto(`file://${info.outputPath("map.html")}`);
  await visitor.getByText("Map note probe").first().click();
  await expect(visitor.getByText(/^This map is not in this file\. It is on the internet, and this page loads nothing from there\./).first()).toBeVisible();
  expect(asked).toEqual([]);
});

test("in the window of the file for visitors, the warning and the size follow the ticks, and the next file has the same exhibits", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("archie.displayName.v1", "E2E Tester"); delete (window as any).showSaveFilePicker; });
  await newExhibit(page, "Old cuttings", "mill");
  await newExhibit(page, "Letters", "envelope");
  await page.goto("/studio/#/letters/about");
  await page.getByRole("textbox", { name: "Description" }).fill("See [the mill](archie:old-cuttings/)");
  const dialog = page.getByRole("dialog"), other = dialog.getByRole("checkbox", { name: "Old cuttings" });
  const left = dialog.getByText("1 link to an exhibit that is not in the copy"), size = dialog.locator(".lede");
  const openWindow = async () => { await openExport(page); await dialog.locator('[data-export="visitors"]').click(); };
  await openWindow();
  await expect(left).toBeVisible();
  await expect(size).toContainText("for “Letters”.");
  await expect(dialog.locator("[data-as-last]")).toHaveCount(0);
  await other.check();
  await expect(left).toHaveCount(0);
  await expect(size).toContainText("for the whole library.");
  await other.uncheck();
  await expect(left).toBeVisible();
  await other.check();
  await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Save file" }).click()]);
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.reload();
  await openWindow();
  await expect(other).toBeChecked();
  await expect(dialog.locator("[data-as-last]")).toContainText("The same exhibits are ticked as in the last file.");
  await expect(left).toHaveCount(0);
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.getByRole("radio", { name: "This exhibit: Letters" })).toBeChecked();
  await expect(left).toBeVisible(); // the choice for the other copies is as it was
});

test("a file for visitors that failed after its window was closed comes back with its exhibits, and the next file has them", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("archie.displayName.v1", "E2E Tester"); delete (window as any).showSaveFilePicker; });
  await newExhibit(page, "Old cuttings", "mill");
  await newExhibit(page, "Letters", "envelope");
  await page.goto("/studio/#/letters/about");
  await page.getByRole("textbox", { name: "Description" }).fill("See [the mill](archie:old-cuttings/)");
  const dialog = page.getByRole("dialog"), other = dialog.getByRole("checkbox", { name: "Old cuttings" });
  const left = dialog.getByText("1 link to an exhibit that is not in the copy"), size = dialog.locator(".lede"), save = dialog.getByRole("button", { name: "Save file" });
  const openWindow = async () => { await openExport(page); await dialog.locator('[data-export="visitors"]').click(); };
  await openWindow();
  await expect(left).toBeVisible();
  await other.check();
  await expect(left).toHaveCount(0);
  await page.evaluate(() => {
    const { getFile } = FileSystemFileHandle.prototype, held = new Promise<void>((go) => { (window as any).go = go; });
    FileSystemFileHandle.prototype.getFile = async function () { await held; return getFile.call(this); };
    const make = URL.createObjectURL;
    URL.createObjectURL = (of) => { if ((window as any).breaks) throw new Error("There is no space for the file."); return make(of); };
    (window as any).breaks = true;
  });
  await save.click();
  await expect(dialog.getByRole("button", { name: "Saving…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await openExport(page); // the button leads back to the work, and this look is about its exhibits
  await expect(size).toContainText("for the whole library.");
  await page.keyboard.press("Escape");
  await page.evaluate(() => (window as any).go());
  await expect(page.getByText("Archie couldn't save your copy. There is no space for the file.")).toBeVisible();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(dialog.getByText("There is no space for the file.")).toBeVisible();
  await expect(other).toBeChecked();
  await expect(size).toContainText("for the whole library.");
  await expect(dialog.locator("[data-names]")).toHaveCount(0); // there are no notes
  await other.uncheck();
  await expect(left).toBeVisible();
  await expect(size).toContainText("for “Letters”.");
  await other.check();
  await expect(left).toHaveCount(0);
  await page.evaluate(() => { (window as any).breaks = false; });
  await Promise.all([page.waitForEvent("download"), save.click()]);
  await dialog.getByRole("button", { name: "Done" }).click();
  await openWindow();
  await expect(other).toBeChecked();
  await expect(dialog.locator("[data-as-last]")).toBeVisible();
});

test("the window of one exhibit's file still names that exhibit when it is opened again after the end", async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem("archie.displayName.v1", "E2E Tester"); delete (window as any).showSaveFilePicker; });
  await newExhibit(page, "Old cuttings", "mill");
  await newExhibit(page, "Letters", "envelope");
  await openExport(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: "This exhibit: Letters" })).toBeChecked();
  await page.evaluate(() => {
    const { getFile } = FileSystemFileHandle.prototype, held = new Promise<void>((go) => { (window as any).go = go; });
    FileSystemFileHandle.prototype.getFile = async function () { await held; return getFile.call(this); };
  });
  await dialog.locator('[data-export="single-file"]').click();
  await expect(dialog.getByText("Making your file…")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => { location.hash = "#/old-cuttings"; });
  await expect(page.getByRole("heading", { level: 1, name: "Old cuttings" })).toBeVisible();
  await openExport(page); // from the page of another exhibit
  await expect(dialog.getByText("Making your file…")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const file = page.waitForEvent("download");
  await page.evaluate(() => (window as any).go());
  await file;
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(dialog).toContainText("It holds the exhibit “Letters”");
});
