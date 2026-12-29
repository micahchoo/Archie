// A section keeps its words when its item is hidden, and visitors read them. Studio says so at once, and at the section.
import { expect, test, type Locator, type Page } from "@playwright/test";
import { createLocalArticle } from "./local-article.js";
import { toNarrative, writeSection } from "./narrative-page.js";

test.setTimeout(90_000);
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1280, 800]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOT}/${name}-${width}.png` });
  }
};
const says = (page: Page | Locator, title: string) => page.getByText(`1 section is about a hidden item. Visitors still read its title and text: “${title}”.`).first();

test("hiding an item names the section that is about it, leads there, and the narrative and Preview say it too", async ({ page }) => {
  await page.goto("/studio/");
  await createLocalArticle(page, "Letters");
  await toNarrative(page);
  await writeSection(page, "Anna says goodbye", "She leaves on Monday."); // about the first item
  const pages = page.getByRole("navigation", { name: "Pages of this exhibit" }), items = page.getByRole("group", { name: "Items — reading order" });
  const act = async (name: string) => { await page.getByRole("button", { name: "More for the selected items" }).click(); await page.getByRole("menuitem", { name }).click(); };
  await pages.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await items.locator("[data-plate-id]").nth(1).click();
  await act("Hide from visitors");
  await expect(page.getByText(/is hidden from visitors\. What/).first()).toBeVisible();
  await expect(items.getByText("Hidden from visitors")).toHaveCount(1);
  await expect(page.getByText(/about a hidden item/)).toHaveCount(0); // no section is about that one
  await items.locator("[data-plate-id]").first().click();
  await act("Hide from visitors");
  await expect(says(page, "Anna says goodbye")).toBeVisible();
  await shot(page, "hide-select");
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(page.getByText(/about a hidden item/)).toHaveCount(0);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await items.locator("[data-plate-id]").first().click();
  const box = page.getByLabel("This item and its notes").getByRole("checkbox", { name: "Hide from visitors" });
  await box.check();
  await expect(says(page, "Anna says goodbye")).toBeVisible();
  await shot(page, "hide-panel");
  await page.getByRole("link", { name: "Open the section" }).first().click();
  const section = page.getByRole("article", { name: "Section 1: Anna says goodbye" });
  await expect(section.getByText("This item is hidden from visitors. They still read this title and text.")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: /Anna says goodbye.*hidden/i })).toBeVisible();
  await shot(page, "hide-narrative");

  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = page.getByRole("dialog", { name: "Preview" });
  await expect(says(preview, "Anna says goodbye")).toBeVisible();
  await shot(page, "hide-preview");
  await preview.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(section.getByText(/hidden from visitors/)).toHaveCount(0);
});

test("the item that is hidden there too has a section as well", async ({ page }) => {
  await page.goto("/studio/");
  await createLocalArticle(page, "Letters");
  await toNarrative(page);
  await writeSection(page, "Anna says goodbye");
  await page.goto("/studio/#/");
  await createLocalArticle(page, "Box one");
  await page.getByLabel("This item and its notes").getByRole("checkbox", { name: "Hide from visitors" }).check();
  await expect(page.getByText(/is also in “Letters”/).first()).toBeVisible();
  await expect(page.getByText(/about a hidden item/)).toHaveCount(0);
  await page.getByRole("button", { name: "Hide there too" }).first().click();
  await expect(says(page, "Anna says goodbye")).toBeVisible();
  await page.getByRole("link", { name: "Open the section" }).first().click();
  await expect(page).toHaveURL(/#\/letters\//);
});
