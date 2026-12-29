// The parts of Studio that load after the start, when the connection is gone (missing-part.svelte.ts). The start's own two,
// the examples and the change of old ids, are in src/library-boot.test.ts.
import { expect, test, type Page } from "@playwright/test";
import { keepExample, toPage } from "./exhibit-pages.js";
import { passageOf } from "./narrative-page.js";

const notice = (page: Page) => page.getByRole("alert").filter({ hasText: "Part of Archie didn't load. Reload to continue." });

for (const file of ["cmdk-entry.ts", "CmdK.svelte"]) {
  test(`Cite says so when ${file} does not load, keeps the words that are selected, and works after a reload`, async ({ page }) => {
    await page.route(`**/src/${file}*`, (route) => route.abort());
    await keepExample(page, "about");
    await toPage(page, "Narrative");
    const text = passageOf(page, 1), selected = () => page.evaluate(() => getSelection()!.toString()), cite = page.getByRole("button", { name: "Cite" }).first();
    await text.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("As the letter says");
    await page.keyboard.press("ControlOrMeta+Shift+ArrowLeft");
    expect(await selected()).toBe("says");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(notice(page)).toBeInViewport();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(text).toHaveText("As the letter says");
    expect(await selected()).toBe("says");

    await page.unrouteAll();
    await notice(page).getByRole("button", { name: "Reload" }).click();
    await expect(notice(page)).toHaveCount(0);
    await expect(text).toHaveText("As the letter says");
    await text.click();
    await cite.click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
}

test("Keep a copy needs nothing more from the network: the work in an example is not lost with the connection", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading/about");
  await expect(page.getByRole("button", { name: "Keep a copy" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const asked: string[] = [];
  await page.route("**/*", (route) => { if (route.request().resourceType() === "script") asked.push(route.request().url()); return route.abort(); });
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(/voynich-reading-copy\/about$/);
  expect(asked).toEqual([]);
  await page.unrouteAll();
  await page.reload();
  await expect(page.getByRole("heading", { name: /\(copy\)/ }).first()).toBeVisible();
});
