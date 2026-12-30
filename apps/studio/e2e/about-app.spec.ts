import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { serveRosettes } from "./local-rosettes.js";

// The amount in use, and the message that storage is full. A real figure changes from one machine to the
// next, so the browser's answer is fixed here.
const useFiveMegabytes = (page: Page) =>
  page.addInitScript(() => {
    navigator.storage.estimate = async () => ({ usage: 5 * 1024 ** 2, quota: 10 * 1024 ** 3 });
  });

/** On a phone the controls of the header are behind one button. */
const more = (page: Page) => page.getByRole("button", { name: "More", exact: true });
const aboutThisApp = async (page: Page) => {
  const phone = await more(page).count() > 0;
  await (phone ? more(page) : page.getByRole("button", { name: "Help" })).click();
  const item = page.getByRole(phone ? "button" : "menuitem", { name: "About this app" });
  await expect(item).toBeInViewport({ ratio: 1 });
  await item.click();
  return page.getByRole("dialog", { name: "About this app" });
};

const createExhibit = async (page: Page) => {
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From this computer", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(resolve(process.cwd(), "public/voynich"));
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("button", { name: /^1 article\b/ })).toBeVisible();
  await expect(page.getByText(/^Adding “/)).toHaveCount(0);
};

test.setTimeout(60_000);

for (const width of [1280, 390]) {
  test(`the library shows how much is stored in About this app, and not over the page (${width}px)`, async ({ page }) => {
    await useFiveMegabytes(page);
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/studio/");
    await expect(page.getByRole("heading", { name: "Library", exact: true })).toBeVisible();

    const about = await aboutThisApp(page);
    await expect(about.locator(".row", { hasText: "Stored on this device" })).toContainText("5.0 MB");

    // The figure has arrived, so a figure over the page would be there too.
    await page.keyboard.press("Escape");
    await expect(about).toBeHidden();
    await expect(width === 390 ? more(page) : page.getByRole("button", { name: "Help" })).toBeFocused();
    await expect(page.getByText(/stored on this device/i)).toHaveCount(0);
  });
}

test("the Help menu stays on a phone screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await createExhibit(page);
  await page.getByRole("button", { name: "Exhibits", exact: true }).click();
  await expect(page.getByRole("button", { name: /Save to disk/ })).toBeVisible();
  await expect(await aboutThisApp(page)).toBeVisible();
});

test("About this app says that Archie is free, and who sees the pictures", async ({ page }) => {
  await page.goto("/studio/");
  await expect((await aboutThisApp(page)).getByText("Archie is free, and its code is open. Your pictures stay on your computer until you send or publish them.")).toBeVisible();
});

test("About this app opens from the editor and shows no figures about Archie's insides", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));

  await serveRosettes(page);
  await page.goto("/studio/#/voynich-rosettes/o/ex-voynich.o9");
  const about = await aboutThisApp(page);
  await expect(about.locator(".row", { hasText: "Unused media" })).toBeVisible();
  await expect(about).not.toContainText(/worker|tiling|slow/i);
  await expect(about.getByRole("textbox")).toHaveCount(0); // nothing here edits authored content

  await page.keyboard.press("Escape");
  await expect(about).toBeHidden();
  expect(consoleErrors, "About this app must not log console errors").toEqual([]);
});

test("About this app says so when pictures were added the slow way", async ({ page }) => {
  await page.addInitScript(() => { (window as any).Worker = class { constructor() { throw new Error("no workers here"); } }; });
  await createExhibit(page);
  const about = await aboutThisApp(page);
  await expect(about.locator(".row", { hasText: "Pictures added the slow way" }).locator(".r-value")).toHaveText(/^[1-9]\d*$/);
});

test.describe("with a finger", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  test("the ⋯ menu is plain rows with words, and nothing names a key", async ({ page }) => {
    await page.goto("/studio/#/voynich-reading/notes");
    await page.getByRole("button", { name: "Keep a copy" }).click();
    await expect(page).toHaveURL(/voynich-reading-copy/);
    await more(page).click();
    for (const act of ["Preview", "Publish library", "Export…", "Start the tutorial", "About this app"]) {
      const row = page.getByRole("button", { name: act, exact: true });
      await expect(row).toBeInViewport({ ratio: 1 });
      await expect(row).toHaveCSS("border-top-width", "0px");
      await expect(row).toHaveCSS("text-align", "left");
    }
    await expect(page.getByRole("button", { name: "Help" })).toHaveCount(0);
    await expect(page.getByText("Keyboard shortcuts")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.goto("/studio/#/voynich-reading-copy/narrative");
    await expect(page.getByRole("button", { name: "Cite" }).first()).toBeVisible();
    await expect(page.locator("kbd").filter({ visible: true })).toHaveCount(0);
  });
});

test("an import that does not fit says so once, in the overview and in the editor's status strip", async ({ page }) => {
  await useFiveMegabytes(page);
  await page.addInitScript(() => {
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = function (...args) {
      if ((window as any).deviceFull) throw new DOMException("device full", "QuotaExceededError");
      return createWritable.apply(this, args);
    };
  });
  await createExhibit(page);

  const full = page.getByText("couldn't be stored on this device. Free some space");
  await expect(full).toHaveCount(0);
  await expect(page.locator(".safety-state")).toHaveText("Only in this browser, not in a file"); // a save on its way would fail too
  await page.evaluate(() => { (window as any).deviceFull = true; });
  await page.getByRole("button", { name: "Add media" }).first().click();
  await page.getByText("From this computer", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(resolve(process.cwd(), "public/voynich"));
  await page.getByRole("button", { name: "Add to exhibit" }).click();
  await expect(full).toBeVisible();
  await expect(page.locator(".safety-state")).toHaveText("Only in this browser, not in a file"); // no work is at risk

  await page.getByRole("button", { name: /^1 article\b/ }).click();
  await expect(page.locator(".status-strip").getByText("couldn't be stored on this device. Free some space")).toBeVisible();
  await expect(full).toHaveCount(1);
});
