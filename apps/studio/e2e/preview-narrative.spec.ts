import { test, expect } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";

test.setTimeout(60_000); // the first preview pays for the viewer's lazy import and a full site projection

test("the first-section cue previews this exhibit's narrative, with edits made a moment ago", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByText("Narrative", { exact: true }).click();
  await page.getByRole("button", { name: "Add a section" }).click();
  await page.getByRole("textbox", { name: "Section title" }).fill("Where the ink begins");
  await page.getByRole("textbox", { name: "Section prose" }).fill("The first stroke is the darkest.");

  const open = page.getByRole("button", { name: "Preview how it opens" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Preview how it opens" });
  await expect(dialog).toBeVisible();
  await expect(page.locator(".canvas-scrim")).toHaveCount(1);

  const reader = dialog.locator("archie-viewer");
  // Lands on THIS exhibit, on its narrative, as the cue above the button promises (ADR-0016).
  await expect(reader.getByText("Where the ink begins").first()).toBeVisible({ timeout: 40_000 });
  await expect(reader.getByText("The first stroke is the darkest.").first()).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/preview-first.png` });
  await reader.getByRole("button", { name: "All items" }).click();
  const lastItem = reader.getByRole("button", { name: /^script/ });
  await lastItem.hover(); // scrolls it into view; fails when the panel cuts the grid off
  await expect(lastItem).toBeInViewport();
  if (process.env.SHOT) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.SHOT}/preview.png` }); }

  // The reader's controls live in its shadow root, which the dialog's Tab-trap cannot list.
  await dialog.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("Tab");
  await expect(reader).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
});
