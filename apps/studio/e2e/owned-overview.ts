import { expect, type Page } from "@playwright/test";

/** Fork the seeded Rosettes example and stay on the copy's overview, where media can be added. */
export async function openOwnedOverview(page: Page): Promise<void> {
  await page.goto("/studio/");
  const card = page.locator("button.card").filter({ hasText: "The Rosettes" }).first();
  await expect(card).toBeVisible();
  await card.click();
  await expect(page.getByRole("group", { name: "Overview mode" })).toBeVisible();
  await page.goto("/studio/#/voynich-rosettes/o/ex-voynich.o9");
  await expect(page.getByRole("navigation", { name: "Exhibit objects" })).toBeVisible();
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(/voynich-rosettes-copy/);
  await expect(page.getByRole("group", { name: "Overview mode" })).toBeVisible();
}
