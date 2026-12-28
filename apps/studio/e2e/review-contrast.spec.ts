import { createRequire } from "node:module";
import { test, expect, type Locator, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";

const require = createRequire(import.meta.url);

/** The lowest contrast of a text as it is PAINTED: its picture is cut into six columns, and each column gives
 *  the ratio of its lightest pixel to its darkest. axe reads CSS colours, so it cannot see a layer that is
 *  painted over the text. */
async function paintedContrast(text: Locator): Promise<number> {
  const png = (await text.screenshot()).toString("base64");
  return text.evaluate(async (_, src) => {
    const picture = await createImageBitmap(await (await fetch(`data:image/png;base64,${src}`)).blob());
    const canvas = new OffscreenCanvas(picture.width, picture.height).getContext("2d")!;
    canvas.drawImage(picture, 0, 0);
    const linear = (v: number) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    const width = Math.floor(picture.width / 6);
    return Math.min(...Array.from({ length: 6 }, (_, column) => {
      const { data } = canvas.getImageData(column * width, 0, width, picture.height);
      let dark = 1, light = 0;
      for (let i = 0; i < data.length; i += 4) {
        const luminance = 0.2126 * linear(data[i]!) + 0.7152 * linear(data[i + 1]!) + 0.0722 * linear(data[i + 2]!);
        dark = Math.min(dark, luminance);
        light = Math.max(light, luminance);
      }
      return (light + 0.05) / (dark + 0.05);
    }));
  }, png);
}

/** What axe finds below the WCAG 1.4.3 contrast, in the page or in one part of it. */
async function contrastFailures(page: Page, within = "html") {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  return page.evaluate(async (selector) => {
    const axe = (window as unknown as { axe: typeof import("axe-core") }).axe;
    const result = await axe.run(selector, { runOnly: ["color-contrast"] });
    return result.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) }));
  }, within);
}

test("sample overview text has sufficient contrast and identifies authored titles", async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/studio/#/sampler");
  await expect(page.locator(".plate[data-plate-id]")).toHaveCount(3);
  await expect(page.locator(".safety-state[role=status]")).toHaveText("Example · edits aren't kept");
  await page.evaluate(() => document.fonts.ready);

  // Read the actual laid-out title, not its hover tooltip or accessible name.
  const title = page.locator(".plate .lbl").first();
  await expect(title).toContainText("Big Buck Bunny");
  const titleSize = await title.evaluate((element) => ({
    height: element.getBoundingClientRect().height,
    lineHeight: Number.parseFloat(getComputedStyle(element).lineHeight),
  }));
  expect(titleSize.height).toBeGreaterThan(titleSize.lineHeight * 1.9);
  expect(titleSize.height).toBeLessThanOrEqual(titleSize.lineHeight * 2 + 1);

  expect(await contrastFailures(page)).toEqual([]);
});

test("the names of the fields in the details form can be read", async ({ page }) => {
  await page.goto("/studio/");
  await page.locator(".librights").click();
  const drawer = page.getByRole("dialog", { name: "Library details" });
  await expect(drawer.getByText("Your name", { exact: true })).toBeVisible();
  expect(await contrastFailures(page, "[role=dialog]")).toEqual([]);

  await drawer.getByRole("tab", { name: /Metadata/ }).click();
  await drawer.getByRole("button", { name: "Add a field" }).click();
  await expect(drawer.getByText("dcterms:accessRights")).toBeVisible();
  expect(await contrastFailures(page, "[role=dialog]")).toEqual([]);
});

test("a section can be read when another media item is in view", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Narrative Not started/ }).click();
  await expect(page.getByText(/^A section is one passage/)).toBeVisible();
  expect(await contrastFailures(page, ".spine")).toEqual([]);

  await page.getByTitle("Add a new section to this exhibit's narrative").click();
  await page.getByRole("textbox", { name: "Section title" }).fill("Letters from the coast");
  expect(await contrastFailures(page, ".spine")).toEqual([]);

  await page.getByRole("navigation", { name: "Exhibit objects" }).getByRole("button", { name: /0 notes/ }).nth(1).click();
  await expect(page.getByText(/^Go to /)).toBeVisible();
  expect(await contrastFailures(page, ".spine")).toEqual([]);
});

test("the page glow does not fade the text in the middle of the library", async ({ page }) => {
  await page.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, (route) => route.abort());
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await page.goto("/studio/");
    const intro = page.getByText("An exhibit is a collection of annotated media");
    await expect(intro).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await paintedContrast(intro), `${size.width}px`).toBeGreaterThanOrEqual(4.5);
  }
});
