// A private window: Firefox and WebKit have a store there that always refuses. Chromium keeps one, so the two answers are
// given here in their words (measured, see find-store.test.ts).
import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";

const strip = (page: Page) => page.getByText(/This window does not let Archie keep your work/);
async function refuse(page: Page, name: string) {
  await page.addInitScript((errorName) => {
    StorageManager.prototype.getDirectory = async () => { throw new DOMException("refused", errorName); };
    StorageManager.prototype.estimate = async () => ({ usage: 0, quota: 1e9 });
    Reflect.deleteProperty(window, "showSaveFilePicker"); // neither of the two has it
    Reflect.deleteProperty(window, "showDirectoryPicker");
  }, name);
}

async function makeOne(page: Page) {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, "public/voynich/herbal.jpg");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 herbal/i }).first().click();
  await page.getByRole("button", { name: /Whole image/ }).first().click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("A leaf of 1431");
  await page.getByRole("button", { name: "Done", exact: true }).click();
}

for (const [browser, error] of [["Firefox", "SecurityError"], ["WebKit", "UnknownError"]] as const) {
  test(`in a private window of ${browser}, a person can work and save a file, and is told that nothing is kept`, async ({ page, context }) => {
    await refuse(page, error);
    await page.goto("/studio/");
    await expect(strip(page)).toBeVisible();
    await makeOne(page);
    await expect(strip(page)).toBeVisible();
    const waiting = page.waitForEvent("download");
    await page.getByRole("button", { name: "Save to disk" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click();
    const file = `${outputFolder("private-window")}/${browser}.zip`;
    await (await waiting).saveAs(file);
    expect(execFileSync("unzip", ["-p", file], { encoding: "latin1" })).toContain("A leaf of 1431");
    expect(execFileSync("unzip", ["-Z1", file], { encoding: "utf8" })).toMatch(/assets\/.+\.(jpg|webp)/);
    await expect(strip(page)).toBeVisible();

    // Another tab has a library of its own. It takes nothing from this one.
    const other = await context.newPage();
    await refuse(other, error);
    await other.goto("/studio/");
    await expect(strip(other)).toBeVisible();
    await expect(other.getByRole("button", { name: /Take over/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Take over/ })).toHaveCount(0);
  });
}

test("a library whose store refuses is not shown as an empty one", async ({ page }) => {
  await page.goto("/studio/");
  await makeOne(page);
  await refuse(page, "UnknownError");
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("Your work is safe");
  await expect(strip(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: /New exhibit/ })).toHaveCount(0);
});
