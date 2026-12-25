import { expect, test } from "@playwright/test";

// The startup screen is static HTML, so only the app's own code can remove it. When a startup file is
// lost, that code never runs: something outside it has to tell the author.
test("a startup file that fails to load says so and offers a reload", async ({ page }) => {
  let blocked = 0;
  await page.route(/\/(src\/App\.svelte|assets\/index-[^/]+\.js)(\?.*)?$/, (route) => { blocked += 1; return route.abort(); });
  await page.goto("/studio/");
  const message = page.getByRole("alert");
  await expect(message).toContainText("Archie couldn’t load.");
  expect(blocked, "the startup file was never requested").toBeGreaterThan(0);
  await expect(page.getByText("Opening the library…")).toHaveCount(0);

  await page.unrouteAll();
  await message.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator("[data-archie-boot-shell]")).toHaveCount(0, { timeout: 30_000 });
});

test("a normal start shows no failure message", async ({ page }) => {
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("[data-archie-boot-shell]")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText("Archie couldn’t load.")).toHaveCount(0);
});
