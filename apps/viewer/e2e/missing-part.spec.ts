import { expect, test, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";

// Each deploy replaces every script file, so a page that stayed open cannot load the parts it had not
// loaded yet. The reader must be told, and must keep what did load.

/** Remove a component's script file. Returns how many times the page asked for it. */
async function withoutPart(page: Page, name: string): Promise<() => number> {
  let asked = 0;
  await page.route(new RegExp(`/_astro/${name}\\.[^/]+\\.js`), (route) => { asked += 1; return route.fulfill({ status: 404 }); });
  return () => asked;
}

test("an exhibit whose reader cannot load says so", async ({ page }) => {
  await goOffline(page);
  const asked = await withoutPart(page, "Reader");
  await page.goto("./#/voynich");
  await page.locator("button.object").first().click();
  await expect(page.getByRole("alert")).toHaveText(/Couldn’t load the viewer\. Reload to try again\./);
  expect(asked(), "the reader's script was never requested").toBeGreaterThan(0);
});

test("a search that cannot load says so and leaves the exhibit in place", async ({ page }) => {
  await goOffline(page);
  const asked = await withoutPart(page, "SearchOverlay");
  await page.goto("./#/voynich");
  await expect(page.locator("button.object").first()).toBeVisible();
  await page.getByRole("button", { name: /Find a note/ }).click();
  await expect(page.getByRole("alert")).toHaveText(/Couldn’t load this part of the viewer\. Reload to try again\./);
  await expect(page.locator("button.object").first()).toBeVisible();
  expect(asked(), "the search script was never requested").toBeGreaterThan(0);
});
