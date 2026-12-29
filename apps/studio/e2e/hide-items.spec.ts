// "Hide from visitors", from the Items page and from the panel of one item: what is stored, and the sign that says it.
import { expect, test, type Page } from "@playwright/test";
import { openOwnedOverview } from "./owned-overview.js";
import { readStored } from "./stored-text.js";

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOT}/${name}-${width}.png` });
  }
};
/** How many items of the copied exhibit are hidden, in library.json. */
const hidden = (page: Page) => readStored(() => page.evaluate(async () => {
  const store = await import("/studio/src/store.ts" as string);
  const own = (await store.loadLibraryMeta()).exhibits.find((e: any) => e.slug.startsWith("voynich-rosettes-copy"));
  return own.objects.filter((o: any) => o.hidden === true).length;
}));

test("an item is hidden from visitors on the Items page, shown again in its panel, and Undo takes each back", async ({ page }) => {
  await openOwnedOverview(page);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^Select all/ }).click();
  await shot(page, "bar");
  await page.getByRole("button", { name: "More for the selected items" }).click();
  await shot(page, "bar-menu");
  await page.getByRole("menuitem", { name: "Hide from visitors" }).click();
  const items = page.getByRole("group", { name: "Items — reading order" });
  await expect(items.getByText("Hidden from visitors").first()).toBeVisible();
  await expect.poll(() => hidden(page)).toBeGreaterThan(0);
  await shot(page, "items-hidden");
  await page.getByRole("button", { name: "More for the selected items" }).click();
  await expect(page.getByRole("menuitem", { name: "Hide from visitors" })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "Show to visitors" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect.poll(() => hidden(page)).toBe(0);

  await page.getByRole("button", { name: "Done", exact: true }).click();
  await items.locator("[data-plate-id]").first().click();
  const panel = page.getByLabel("This item and its notes"), box = panel.getByRole("checkbox", { name: "Hide from visitors" });
  await box.check();
  await expect(panel.getByText("Hidden from visitors")).toBeVisible();
  await expect.poll(() => hidden(page)).toBe(1);
  await box.scrollIntoViewIfNeeded();
  await shot(page, "panel-foot");
  await panel.getByText("Hidden from visitors").scrollIntoViewIfNeeded();
  await shot(page, "panel-head");
  await box.uncheck();
  await expect(panel.getByText("Hidden from visitors")).toHaveCount(0);
  await expect.poll(() => hidden(page)).toBe(0);
});
