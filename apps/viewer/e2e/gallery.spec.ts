import { fileURLToPath } from "node:url";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-a897 / UX-AUDIT-viewer-browse V6/V7/V20/V21 — the gallery inherits Studio's LibraryHome
// decisions: search spans exhibits AND images, covers resolve, the wall opens dense.

test.describe("the gallery", () => {
  test.beforeEach(async ({ page }) => {
    await goOffline(page);
    await page.goto("./");
    await expect(page.locator("a.card").first()).toBeVisible();
  });

  test("a tree-relative cover resolves against the published tree (V7)", async ({ page }) => {
    // The audit first read this as "the exhibit declares no cover". It doesn't: the cover WAS
    // declared and on disk, and the src was a tree-relative ref ("screenshots/assets/...") emitted
    // into a page served from a different depth, so it 404'd. `publishedAssetUrl` anchors it.
    //
    // The seed's `screenshots` exhibit is the only one with a LOCAL cover — every other sample points
    // at a remote IIIF service — so it is both the regression case and the one cover this offline
    // suite can prove actually decodes.
    const srcs = await page.locator("img.cover").evaluateAll((els) =>
      els.map((e) => (e as HTMLImageElement).getAttribute("src") ?? ""),
    );
    expect(srcs.length).toBeGreaterThan(0);

    // No src may be a bare tree-relative ref — that is the bug's exact signature.
    for (const s of srcs) {
      expect(s, `cover src must be absolute or root-anchored, got ${s}`).toMatch(/^([a-z][a-z0-9+.-]*:|\/\/|\/)/i);
    }

    const local = srcs.find((s) => s.includes("/published/"));
    expect(local, "the seed's local cover should be anchored under /published/").toBeTruthy();

    // Anchored is not the same as loading — assert the bytes actually decoded.
    await expect.poll(() => page.locator(`img.cover[src="${local}"]`).evaluate(
      (e) => (e as HTMLImageElement).complete && (e as HTMLImageElement).naturalWidth > 0,
    ), { message: `${local} did not decode` }).toBe(true);
  });

  test("search reaches images as well as exhibits (V6)", async ({ page }) => {
    // Before the fix the lens was an either/or toggle, so a title search could not see images at all.
    // Searching shows BOTH groups, each with its own count, and hides the lens while it does.
    await page.locator("input.search").fill("ros");
    const heads = page.locator("h2.group-head");
    await expect(heads).toHaveCount(2);
    await expect(heads.nth(0)).toHaveText(/^Exhibits \(\d+\)$/);
    await expect(heads.nth(1)).toHaveText(/^Images \(\d+\)$/);

    // A term in the seed that matches on both sides, so this fails if either half stops being searched.
    await expect(heads.nth(0)).not.toHaveText("Exhibits (0)");
    await expect(heads.nth(1)).not.toHaveText("Images (0)");
  });
});

// A visitor opens one exhibit after another, so the way back must lead to the place they left. The test
// moves only with the visitor's own controls: a page load would start the gallery again.
test.describe("coming back to the gallery", () => {
  const LIBRARY_FILE = fileURLToPath(new URL("../libraries/archie-library.archie.zip", import.meta.url));
  const search = (page: Page) => page.locator("input.search");
  const top = (page: Page) => page.locator(".route").evaluate((el) => el.scrollTop);

  /** Scroll down to the link, open it, and say how far down the page was. */
  async function open(page: Page, link: Locator): Promise<number> {
    await link.scrollIntoViewIfNeeded();
    const left = await top(page);
    expect(left, "the gallery must be scrolled, or its place cannot be lost").toBeGreaterThan(100);
    await link.click();
    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toBeVisible();
    await expect(search(page)).toHaveCount(0);
    return left;
  }

  test.beforeEach(async ({ page }) => {
    await goOffline(page);
    await page.setViewportSize({ width: 1000, height: 500 });
    await page.goto("./");
    await expect(page.locator("a.card").first()).toBeVisible();
  });

  test("the breadcrumb and browser Back return to the same card", async ({ page }) => {
    const card = page.locator("a.card").last();
    const left = await open(page, card);
    await page.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link").first().click();
    await expect(card).toBeFocused();
    expect(await top(page)).toBe(left);

    await card.click();
    await expect(search(page)).toHaveCount(0);
    await page.goBack();
    await expect(card).toBeFocused();
    expect(await top(page)).toBe(left);
  });

  test("a search is still there", async ({ page }) => {
    await search(page).fill("a");
    const tile = page.locator("a.tile").nth(6);
    const heads = await page.locator("h2.group-head").allTextContents();
    const left = await open(page, tile);
    await page.goBack();
    await expect(tile).toBeFocused();
    await expect(search(page)).toHaveValue("a");
    await expect(page.locator("h2.group-head")).toHaveText(heads);
    expect(await top(page)).toBe(left);
  });

  test("All images is still open, at the same image", async ({ page }) => {
    await page.getByRole("button", { name: "All images" }).click();
    const tile = page.locator("a.tile").last();
    const left = await open(page, tile);
    await page.goBack();
    await expect(tile).toBeFocused();
    await expect(tile).toBeInViewport();
    await expect(page.getByRole("button", { name: "All images" })).toHaveAttribute("aria-pressed", "true");
    expect(await top(page)).toBe(left);
  });

  test("another library starts at its own top, without the old search", async ({ page }) => {
    await search(page).fill("a");
    const left = await open(page, page.locator("a.tile").nth(6));
    await page.goBack();
    await expect.poll(() => top(page)).toBe(left);

    await page.getByRole("button", { name: "Open another library" }).click();
    await page.locator('input[type="file"]').setInputFiles(LIBRARY_FILE);
    await expect(page.locator("a.card").first()).toBeVisible();
    await expect(search(page)).toHaveValue("");
    expect(await top(page)).toBe(0);
  });
});
