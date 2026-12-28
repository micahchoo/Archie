// A dialog taller than the window scrolls between its title and its action row: both stay in view, so the
// form never looks finished without a button. The window here is low, so each of these dialogs must scroll.
import { openPlaces, toCopies } from "./exhibit-pages.js";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { forkExample } from "./fork-example.js";

test.use({ viewport: { width: 1280, height: 560 } });

async function expectHeld(dialog: Locator, title: string | RegExp, action: string | RegExp) {
  const heading = dialog.getByRole("heading", { name: title });
  const button = dialog.getByRole("button", { name: action, exact: true });
  await expect(heading).toBeInViewport({ ratio: 1 });
  await expect.poll(() => dialog.evaluate((d) => d.scrollHeight > d.clientHeight + 40), "the dialog must be taller than the window").toBe(true);
  for (const end of [0, 1]) {
    await dialog.evaluate((d, at) => { d.scrollTop = at * d.scrollHeight; }, end);
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect(button).toBeInViewport({ ratio: 1 });
  }
}

test("the map and the spreadsheet import keep their title and buttons in view", async ({ page }) => {
  await forkExample(page);
  await page.goto("/studio/#/voynich-rosettes-copy");
  await page.getByRole("button", { name: /Add media/ }).click();
  await page.getByText("A map", { exact: true }).click();
  const map = page.getByRole("dialog");
  await expectHeld(map, "Add a map", "Add to exhibit");

  // A field that takes the focus is not behind the held rows.
  const zoom = map.getByLabel("Max zoom");
  await map.evaluate((d) => { d.scrollTop = 0; });
  await zoom.focus();
  const [field, button] = [await zoom.boundingBox(), await map.getByRole("button", { name: "Add to exhibit" }).boundingBox()];
  expect(field!.y + field!.height).toBeLessThan(button!.y);
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Add media" }).click();
  await page.getByRole("button", { name: "Import metadata…" }).click();
  const sheet = page.getByRole("dialog", { name: "Import metadata" });
  await sheet.locator("input[type=file]").setInputFiles({
    name: "catalogue.csv", mimeType: "text/csv",
    buffer: Buffer.from("Title,Creator,Date,Subject,Type,Identifier,Source\nRosettes,Ann,1940,Plants,Photo,7,Box 1\n"),
  });
  await expect(sheet.getByRole("row", { name: /Source/ })).toBeAttached();
  await expectHeld(sheet, "Import metadata", /^Import/);
});

test("each step of Publish and Export keeps its title and buttons in view", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  await forkExample(page);
  const dialog = await openPlaces(page);
  await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(1);
  await expectHeld(dialog, "Where should your website be?", "Next");
  await dialog.getByRole("button", { name: "Next" }).click();
  await expectHeld(dialog, "Put your site on GitHub", "Publish");
  await dialog.getByRole("button", { name: "← Back" }).click();
  await toCopies(dialog);
  await expectHeld(dialog, "Give it to somebody", "← Back");
});

test("Add a field starts with the common fields, and finds one by its everyday name", async ({ page }) => {
  await forkExample(page);
  await page.goto("/studio/#/voynich-rosettes-copy/about");
  await page.getByRole("button", { name: "Add a field" }).click();
  const options = page.getByRole("listbox", { name: "Metadata fields" }).getByRole("option");
  await expect(page.getByText("Common fields", { exact: true })).toBeVisible();
  await expect(options.first()).toContainText(/^(Creator|Date|Subject|Type|Identifier|Source|Spatial Coverage)/);
  await page.getByRole("combobox", { name: "Search metadata fields" }).fill("place");
  await expect(options.first()).toContainText("Spatial Coverage");
});
