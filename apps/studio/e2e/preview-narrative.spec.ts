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

test("the preview opens with Prev and Next in view, below a credit line", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Details — article" }).click();
  // The credit line shares the reader's top bar, so its length changes how much height is left.
  const credit = "Beinecke Rare Book and Manuscript Library, Yale University. ".repeat(4).trim();
  await page.getByPlaceholder("Who to credit when this object is shown or shared").fill(credit);
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("button", { name: /^1 article$/ }).click();
  await page.getByText("Narrative", { exact: true }).click();
  for (const title of ["Where the ink begins", "Where the ink ends"]) {
    await page.getByRole("button", { name: "Add a section" }).click();
    await page.getByRole("textbox", { name: "Section title" }).last().fill(title);
  }
  await page.getByRole("button", { name: "Preview how it opens" }).click();

  const reader = page.locator("archie-viewer");
  const next = reader.getByRole("button", { name: /next/i });
  await expect(next).toBeAttached({ timeout: 40_000 });
  await expect(reader.getByText(credit).first()).toBeInViewport({ ratio: 1 });
  // No scroll and no click came before this: a click would scroll the button into view by itself.
  await expect(next).toBeInViewport({ ratio: 1 });
  await next.click();
  await expect(reader.getByText("Section 2 of 2", { exact: true })).toBeInViewport({ ratio: 1 });

  // The height is Studio's request. A page that does not ask for it keeps the reader at 70vh.
  // So does a page that asks for it and gives no height: the reader must not shrink to nothing.
  const [noHeight, noFill] = await reader.evaluate((el) => {
    const share = () => el.shadowRoot!.querySelector<HTMLElement>(".reader")!.offsetHeight / window.innerHeight;
    el.style.height = "auto";
    const noHeight = share();
    el.style.height = "";
    el.removeAttribute("fill");
    return [noHeight, share()];
  });
  expect(noHeight).toBeCloseTo(0.7, 2);
  expect(noFill).toBeCloseTo(0.7, 2);
});
