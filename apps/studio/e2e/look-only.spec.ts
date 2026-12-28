// To open an exhibit, look and leave is not an edit: the copy outside the browser stays "Saved" and no file
// in it is written. App decides what leaving does, so only a drive through App can show it.
import { expect, test, type Page } from "@playwright/test";
import { createLocalArticle, openLocalArticle } from "./local-article.js";
import { expectStored } from "./stored-text.js";

test.setTimeout(120_000);

const state = (page: Page) => page.locator(".safety-state").first();
const exhibits = (page: Page) => page.getByRole("button", { name: /Exhibits/ }).first();
const overview = (page: Page) => page.getByRole("button", { name: "Overview", exact: true });
const plates = (page: Page) => page.getByRole("group", { name: "Media items — reading order" });
const noteText = (page: Page) => page.locator(".note-editor-region").getByRole("textbox").first();

async function addNote(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  await noteText(page).fill(text);
  await noteText(page).blur();
  await expectStored(page, text);
}

/** Two exhibits with one note each, and the second one open. Returns their slugs. */
async function twoExhibits(page: Page): Promise<[string, string]> {
  const slug = () => new URL(page.url()).hash.split("/")[1]!;
  await openLocalArticle(page);
  await addNote(page, "Note of the first");
  const first = slug();
  await overview(page).click();
  await exhibits(page).click();
  await createLocalArticle(page, "Second");
  await addNote(page, "Note of the second");
  return [first, slug()];
}

/** Counts from now on: files written outside Studio's own store, and times that the copy was called behind. */
const startCount = (page: Page) => page.evaluate(() => { (window as any).outside = 0; (window as any).behind = 0; });
const count = (page: Page) => page.evaluate(() => ({ files: (window as any).outside, behind: (window as any).behind }));

/** Open the item that has the note. A click while the import still runs can have put it on another item. */
const look = async (page: Page) => {
  await plates(page).getByRole("button", { name: /1 note$/ }).click();
  const card = page.getByRole("list", { name: "Notes on this object" }).locator(".note-opt").first();
  if (await card.getAttribute("aria-expanded") === "false") await card.click(); // a note left open is open again
  await expect(noteText(page)).toBeVisible();
};

/** From here the next exhibit's items cannot be mistaken for those of the one before. */
async function toLibrary(page: Page): Promise<void> {
  await overview(page).click();
  await exhibits(page).click();
  await expect(page.locator("button.card").first()).toBeVisible();
}

/** From the library: open an exhibit, look at a note, and leave by each way that keeps the page. */
async function lookAndLeave(page: Page, [first, second]: [string, string]): Promise<void> {
  const goTo = (place: string) => page.evaluate((p) => { location.hash = p; }, `#/${place}`);
  await goTo(first);
  await look(page);
  await overview(page).click();
  await look(page);
  await goTo(second); // straight to another exhibit
  await expect(page).toHaveURL(new RegExp(`#/${second}$`));
  await look(page);
  await page.goBack(); // to the overview
  await expect(plates(page)).toBeVisible();
  await exhibits(page).click();
  await expect(page.locator("button.card").first()).toBeVisible();
  await goTo(first);
  await expect(plates(page)).toBeVisible();
  await page.goBack(); // to the library
  await expect(page.locator("button.card").first()).toBeVisible();
}

/** Preview the library, and close the preview. */
async function preview(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Preview" });
  await expect(dialog.locator("archie-viewer .grid li").first()).toBeVisible({ timeout: 40_000 });
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
}
const folderText = (page: Page, folder: string, file: string) => page.evaluate(async ([folder, file]) => {
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder");
  return (await (await (await root.getDirectoryHandle(folder!)).getFileHandle(file!)).getFile()).text();
}, [folder, file]);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    const w = window as any;
    w.outside = 0; w.behind = 0;
    // The binding's record says `saved` only while the copy holds every edit, and it is stored at once.
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === "archie.activeBinding.v1" && !JSON.parse(value).saved) w.behind += 1;
      setItem.call(this, key, value);
    };
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      const path = await (await navigator.storage.getDirectory()).resolve(this);
      if (path?.[0] === "picked-folder") w.outside += 1;
      return createWritable.call(this, options);
    };
  });
});

test("looking at exhibits and at a preview leaves a linked folder alone, and an edit made just before reaches it", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true });
  });
  const slugs = await twoExhibits(page);
  await page.keyboard.press("Control+s");
  await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
  await toLibrary(page);
  await startCount(page);
  await lookAndLeave(page, slugs);
  await expect(state(page)).toHaveText(/Saved · folder/);
  expect(await count(page)).toEqual({ files: 0, behind: 0 });

  await page.reload(); // closing the page is a way to leave too
  await expect(page.locator("button.card").first()).toBeVisible();
  await expect(state(page)).toHaveText(/Saved · folder/);
  expect(await count(page)).toEqual({ files: 0, behind: 0 });

  await preview(page);
  expect(await count(page)).toEqual({ files: 0, behind: 0 });
  await page.locator(`[data-exhibit="${slugs[1]}"]`).locator("xpath=..").locator(".edit-meta").click();
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Named just before a preview");
  await page.keyboard.press("Escape");
  await preview(page);
  await expect.poll(() => folderText(page, slugs[1], "manifest.json"), { timeout: 60_000 }).toContain("Named just before a preview");

  await page.evaluate((slug) => { location.hash = `#/${slug}`; }, slugs[0]);
  await look(page);
  await noteText(page).fill("Changed at the last moment");
  // Blur hands the text over, and the switch comes long before the autosave delay ends.
  await page.evaluate((slug) => { (document.activeElement as HTMLElement).blur(); location.hash = `#/${slug}`; }, slugs[1]);
  await expect.poll(() => folderText(page, slugs[0], "manifest.json"), { timeout: 60_000 }).toContain("Changed at the last moment");
  await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
});

test("a library kept in a zip file stays saved while it is only looked at, also in a preview", async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; });
  const slugs = await twoExhibits(page);
  await page.keyboard.press("Control+s");
  await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  await expect(state(page)).toHaveText(/^Saved/);
  await toLibrary(page);
  await startCount(page);
  await lookAndLeave(page, slugs);
  await preview(page);
  await expect(state(page)).toHaveText(/^Saved/);
  expect(await count(page)).toEqual({ files: 0, behind: 0 });
});
