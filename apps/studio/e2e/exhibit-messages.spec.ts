// What Archie says about an import: a failure looks like one, and it is said in the exhibit that it is about.
import { copyFile, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";
import { toPage } from "./exhibit-pages.js";

const PHOTOS = resolve(import.meta.dirname, "../public/voynich");
const HOST = "https://archie-iiif.test";
const TORN = /“torn\.jpg” isn't a readable image/; // not the progress line, which names it too
const said = (page: Page, text: string | RegExp) => page.getByRole("status").filter({ hasText: text });
const dialog = (page: Page) => page.locator(".dialog");

/** A folder with one photo, and one file that only has the name of a photo. */
async function halfGoodFolder(info: TestInfo): Promise<string> {
  const folder = info.outputPath("photos");
  await mkdir(folder, { recursive: true });
  await copyFile(resolve(PHOTOS, "herbal.jpg"), resolve(folder, "herbal.jpg"));
  await writeFile(resolve(folder, "torn.jpg"), "not a picture");
  return folder;
}

async function newExhibit(page: Page, title: string): Promise<void> {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.locator("#createTitle").fill(title);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
}
/** Until its overview is on screen, it may not be stored yet. */
const opened = (page: Page, title: string) => expect(page.getByRole("heading", { name: title })).toBeVisible();

async function addFolder(page: Page, folder: string): Promise<void> {
  await page.getByRole("button", { name: "Add media" }).first().click();
  await chooseFolder(page, folder);
  await dialog(page).getByRole("button", { name: "Add to exhibit", exact: true }).click();
}

const toLibrary = (page: Page) => page.getByRole("button", { name: /Exhibits/ }).first().click();
const openCard = (page: Page, title: string) => page.getByRole("button", { name: new RegExp(`^${title}`) }).first().click();

/** From now on the library file cannot be written, as when the device is full. */
const fillTheDevice = (page: Page) => page.evaluate(() => {
  const open = FileSystemFileHandle.prototype.createWritable;
  FileSystemFileHandle.prototype.createWritable = async function (...args) {
    if (this.name === "library.json") throw new DOMException("no space left", "QuotaExceededError");
    return open.apply(this, args);
  };
});

/** Paste a collection of two books. `broken` ones cannot be fetched. */
async function chooseCollection(page: Page, broken = false): Promise<void> {
  await page.route(`${HOST}/**`, (route) => {
    const url = route.request().url();
    if (url.endsWith("collection.json")) return route.fulfill({ json: {
      "@context": "https://iiif.io/api/presentation/3/context.json", type: "Collection", label: { none: ["Two books"] },
      items: ["one", "two"].map((n) => ({ id: `${HOST}/${n}.json`, type: "Manifest", label: { none: [`Book ${n}`] } })),
    } });
    if (broken || !url.endsWith(".json")) return route.fulfill({ status: 404, body: "not found" });
    return route.fulfill({ json: {
      "@context": "https://iiif.io/api/presentation/3/context.json", id: url, type: "Manifest", label: { none: [`Book ${url.includes("one") ? "one" : "two"}`] },
      items: [{ type: "Canvas", label: { none: ["Page 1"] }, width: 800, height: 600, items: [{ type: "AnnotationPage", items: [
        { type: "Annotation", motivation: "painting", body: { type: "Image", id: `${HOST}/page.jpg` } }] }] }],
    } });
  });
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByLabel("IIIF link").fill(`${HOST}/collection.json`);
  await expect(page.getByText("Two books", { exact: true })).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
});

test("in the editor a loss has a warning sign, and an addition has a tick", async ({ page }, info) => {
  await newExhibit(page, "Field notes");
  await opened(page, "Field notes");
  await addFolder(page, await halfGoodFolder(info));
  await expect(said(page, TORN).locator("[data-icon=triangle-alert]")).toBeVisible();
  await addFolder(page, await halfGoodFolder(info)); // two items, and with them the column that adds more
  await expect(page.locator("[data-plate-id]")).toHaveCount(2);
  await page.getByRole("button", { name: /^1 / }).first().click();
  await expect(page.getByLabel("This item and its notes")).toBeVisible();
  await expect(said(page, TORN).locator("[data-icon=triangle-alert]")).toBeVisible();
  await addFolder(page, resolve(PHOTOS));
  await expect(said(page, /Added 5 files to “Field notes”\./).locator("[data-icon=check]")).toBeVisible();
});

test("a loss stays in its exhibit: not in the next one, and still there on the way back", async ({ page }, info) => {
  await newExhibit(page, "Field notes");
  await opened(page, "Field notes");
  await addFolder(page, await halfGoodFolder(info));
  await expect(said(page, TORN)).toBeVisible();
  await toLibrary(page);
  await newExhibit(page, "Second trip");
  await opened(page, "Second trip");
  await expect(page.getByText(TORN)).toHaveCount(0);
  await toLibrary(page);
  await openCard(page, "Field notes");
  await expect(said(page, TORN)).toBeVisible();
});

test("an import that ends after the author left is said where they are, with the way to its exhibit", async ({ page }, info) => {
  await newExhibit(page, "Field notes");
  await opened(page, "Field notes");
  await page.evaluate(() => {
    const released = new Promise<void>((resolve) => { (window as any).finishImport = resolve; });
    const open = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      if (this.name === "library.json") await released;
      return open.apply(this, args);
    };
  });
  await addFolder(page, await halfGoodFolder(info));
  await expect(page.getByRole("button", { name: /^1 / }).first()).toBeVisible(); // it only waits to be stored
  await toLibrary(page);
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await expect(page.getByText(TORN)).toHaveCount(0);
  await page.evaluate(() => (window as any).finishImport());
  await expect(said(page, TORN).locator("[data-icon=triangle-alert]")).toBeVisible();

  await page.getByRole("button", { name: "Open “Field notes”" }).click();
  await opened(page, "Field notes");
  await expect(said(page, TORN)).toHaveCount(1);
  await page.getByRole("button", { name: "Dismiss" }).click();
  await toLibrary(page);
  await expect(page.getByText(TORN)).toHaveCount(0);
});

test("files that reached the screen but not the device are not called added", async ({ page }) => {
  await newExhibit(page, "Field notes");
  await opened(page, "Field notes");
  await fillTheDevice(page);
  await addFolder(page, PHOTOS);
  await expect(said(page, /not stored/).locator("[data-icon=triangle-alert]")).toBeVisible();
  await expect(page.getByText(/Added \d+ file/)).toHaveCount(0);
});

test("a new exhibit that could not be stored is not made", async ({ page }) => {
  const told: string[] = [];
  page.on("dialog", (d) => { told.push(d.message()); void d.accept(); });
  await fillTheDevice(page);
  await newExhibit(page, "Field notes");
  await expect.poll(() => told).toEqual([expect.stringMatching(/wasn't created/)]);
  await expect(page.getByRole("button", { name: /^Field notes/ })).toHaveCount(0);
});

test("a collection that the device has no room for does not say that it was imported", async ({ page }) => {
  await chooseCollection(page);
  await fillTheDevice(page);
  await dialog(page).getByRole("button", { name: "Create 2 exhibits" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Import stopped" })).toBeVisible();
  await expect(dialog(page)).toContainText("nothing was imported");
  await dialog(page).getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("button", { name: /^Book / })).toHaveCount(0);
});

test("a manifest that the device has no room for says what is stored, and Try again stores all of its pages", async ({ page }) => {
  const told: string[] = [], pages = 60;
  page.on("dialog", (d) => { told.push(d.message()); void d.accept(); });
  await page.route(`${HOST}/**`, (route) => route.request().url().endsWith(".json")
    ? route.fulfill({ json: {
      "@context": "https://iiif.io/api/presentation/3/context.json", id: `${HOST}/register.json`, type: "Manifest", label: { none: ["Register"] },
      items: Array.from({ length: pages }, (_, i) => ({ type: "Canvas", label: { none: [`f. ${i}`] }, width: 800, height: 600, items: [{ type: "AnnotationPage", items: [
        { type: "Annotation", motivation: "painting", body: { type: "Image", id: `${HOST}/${i}.jpg` } }] }] })),
    } })
    : route.fulfill({ status: 404, body: "not found" }));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByLabel("IIIF link").fill(`${HOST}/register.json`);
  await expect(page.getByText("Register", { exact: true })).toBeVisible();
  // The exhibit still fits. Its pages do not, until there is room again.
  await page.evaluate(() => {
    const open = FileSystemFileHandle.prototype.createWritable;
    let writes = 0;
    Object.assign(window, { full: true });
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      if (this.name === "library.json" && (window as any).full && writes++ > 0) throw new DOMException("no space left", "QuotaExceededError");
      return open.apply(this, args);
    };
  });
  await dialog(page).getByRole("button", { name: "Create exhibit", exact: true }).click();
  await expect.poll(() => told).toEqual([expect.stringMatching(/^“Register” is stored, but its 60 items are not\. .*no space left/)]);
  await expect(page.locator("[data-plate-id]")).toHaveCount(pages);

  await page.evaluate(() => Object.assign(window, { full: false }));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.reload();
  await expect(page.locator("[data-plate-id]")).toHaveCount(pages);
});

test("a collection of which nothing came in says so, and leads back to the list", async ({ page }) => {
  await chooseCollection(page, true);
  await dialog(page).getByRole("button", { name: "Create 2 exhibits" }).click();
  await expect(dialog(page).getByRole("heading", { name: "Nothing was imported" })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Back" }).click();
  await expect(dialog(page).getByRole("button", { name: "Create 2 exhibits" })).toBeEnabled();
});

test("an editor part that did not load does not go on saying that it loads", async ({ page }, info) => {
  await page.route(/\/Canvas\.svelte(\?.*)?$/, (route) => route.abort());
  await page.reload(); // the first page fetches this part ahead, so it can be here already
  await newExhibit(page, "Field notes");
  await opened(page, "Field notes");
  await addFolder(page, await halfGoodFolder(info));
  await page.getByRole("button", { name: /^1 / }).first().click();
  await expect(page.locator(".canvas-plate")).toContainText("didn't load");
  await expect(page.getByText("Loading…")).toHaveCount(0);
});

test("a new exhibit of a deleted one's name has no old message", async ({ page }, info) => {
  await newExhibit(page, "Field notes");
  await opened(page, "Field notes");
  await addFolder(page, await halfGoodFolder(info));
  await expect(said(page, TORN)).toBeVisible();
  await toPage(page, "About");
  await page.getByRole("button", { name: "Delete exhibit…" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete exhibit" }).click();
  await expect(page.getByText(/^Deleted “Field notes”/)).toBeVisible();
  await newExhibit(page, "Field notes");
  await opened(page, "Field notes");
  await expect(page.getByRole("button", { name: "Add media" }).first()).toBeVisible();
  await expect(page.getByText(TORN)).toHaveCount(0);
});

test("files that are left out and scans that are damaged are named, before and after, until the author closes the message", async ({ page }, info) => {
  const shot = async (name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` }); };
  const folder = await halfGoodFolder(info);
  await writeFile(resolve(folder, "torn 2.jpg"), "not a picture");
  for (const name of ["Guide.pdf", "Letters.pdf", "list.docx", "notes.txt", ".DS_Store"]) await writeFile(resolve(folder, name), "x");
  const LEFT = /4 files are left out: .*“Guide\.pdf”.* and 1 more\. Archie takes only images, audio and video\. To add a PDF, save its pages as images/;
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, folder);
  await expect(dialog(page).getByText(LEFT)).toBeVisible();
  await shot("left-out");
  await dialog(page).getByRole("button", { name: "Create exhibit" }).click();
  const message = said(page, /2 images couldn't be read: “torn 2\.jpg” and “torn\.jpg”\./);
  await expect(message).toContainText(LEFT);
  await shot("damaged");
  await toPage(page, "Notes");
  await toPage(page, "Items");
  await expect(message).toBeVisible();
  await message.getByRole("button", { name: "Dismiss" }).click();
  await expect(message).toHaveCount(0);
});
