// The browser has lost its store, and made a new, empty one without an error.
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";

const said = (page: Page) => page.getByRole("alert").filter({ hasText: "Archie had a library in this browser, and the browser no longer has it." });
async function loseStore(page: Page) {
  await page.goto("/studio/favicon.svg"); // no Archie there that writes
  await page.evaluate(async () => {
    const root = await navigator.storage.getDirectory() as any;
    const names: string[] = [];
    for await (const name of root.keys()) names.push(name);
    for (const name of names) await root.removeEntry(name, { recursive: true });
  });
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
}
async function makeOne(page: Page) {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, "public/voynich/herbal.jpg");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("button", { name: /^1 herbal/i }).first()).toBeVisible();
}

test("a library that the browser lost is missed, and a file opens from there", async ({ page }, info) => {
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await loseStore(page);
  await expect(said(page)).toHaveCount(0); // only looked at

  await makeOne(page);
  await page.waitForTimeout(500);
  await loseStore(page);
  await expect(said(page)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 800 });
  await page.screenshot({ path: info.outputPath("phone.png") });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({ path: info.outputPath("desktop.png") });
  const picker = page.waitForEvent("filechooser");
  await said(page).getByRole("button", { name: "Open a library file…" }).click();
  await picker;
  await page.reload();
  await expect(said(page)).toBeVisible();

  await makeOne(page);
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await expect(said(page)).toHaveCount(0);
});
