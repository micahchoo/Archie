import { expect, test, type Page } from "@playwright/test";
import { canvasInk, goOffline } from "./offline.js";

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
  const said = page.getByRole("alert");
  await expect(said).toContainText("This exhibit couldn’t be opened. Reload to try again.");
  expect(asked(), "the reader's script was never requested").toBeGreaterThan(0);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await said.getByRole("button", { name: "Reload" }).click();
  await expect(page.locator(".reader")).toBeVisible(); // at the same item
});

test("a search that cannot load says so and leaves the exhibit in place", async ({ page }) => {
  await goOffline(page);
  const asked = await withoutPart(page, "SearchOverlay");
  await page.goto("./#/voynich");
  await expect(page.locator("button.object").first()).toBeVisible();
  await page.getByRole("button", { name: /Find a note/ }).click();
  await expect(page.getByRole("alert")).toContainText("The note search couldn’t be loaded.");
  await expect(page.locator("button.object").first()).toBeVisible();
  expect(asked(), "the search script was never requested").toBeGreaterThan(0);
});

test("a gallery whose app cannot load says so, and its links stay", async ({ page }) => {
  await goOffline(page);
  await withoutPart(page, "ViewerShell");
  await page.goto("./");
  await expect(page.getByRole("alert")).toContainText("couldn’t be loaded");
  await expect(page.getByRole("button", { name: "Reload" })).toBeVisible();
  await expect(page.locator('a.card[href$="/voynich/"]')).toBeVisible();
  await expect(page.getByText("Opening the library…").filter({ visible: true })).toHaveCount(0);
});

for (const [asked, hash, said, cards] of [
  ["another library", "#/?src=https%3A%2F%2Fexample.org%2Flibrary%2F", "This library couldn’t be opened. Reload to try again.", 0],
  ["an exhibit", "#/voynich", "This exhibit couldn’t be opened. Reload to try again.", 1],
] as const) {
  test(`a link to ${asked} whose app cannot load says what did not open`, async ({ page }) => {
    await goOffline(page);
    await withoutPart(page, "ViewerShell");
    await page.goto(`./${hash}`);
    await expect(page.getByRole("alert")).toContainText(said);
    await expect(page.locator('a.card[href$="/voynich/"]')).toHaveCount(cards);
  });
}

test("an image that did not load can be tried again in its place", async ({ page }) => {
  await goOffline(page);
  await page.route(/\/screenshots\/assets\//, (route) => route.abort());
  await page.goto("./#/screenshots");
  const said = page.getByRole("alert");
  await expect(said).toContainText("This image couldn’t be loaded.");
  await page.unroute(/\/screenshots\/assets\//);
  await said.getByRole("button", { name: "Try again" }).click();
  await expect(said).toHaveCount(0);
  await expect.poll(() => canvasInk(page)).toBeGreaterThan(50);
});
