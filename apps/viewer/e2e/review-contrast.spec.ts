import { createRequire } from "node:module";
import { test, expect, type Locator } from "@playwright/test";
import { goOffline } from "./offline.js";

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

test("mobile gallery keeps readable text and its first exhibit above the fold", async ({ page }) => {
  await goOffline(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  await expect(page.locator("a.card").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);

  const summary = page.locator("#gallery-summary");
  const more = page.getByRole("button", { name: "Read more", exact: true });
  await expect(more).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const collapsed = (await summary.boundingBox())!.height;
  const firstTitle = page.locator(".c-title").first();
  await expect(firstTitle).toBeInViewport({ ratio: 1 });
  const titleBox = (await firstTitle.boundingBox())!;
  expect(titleBox.y + titleBox.height).toBeLessThan(844 * 0.8);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await more.click();
  const less = page.getByRole("button", { name: "Show less", exact: true });
  await expect(less).toHaveAttribute("aria-expanded", "true");
  await expect.poll(async () => (await summary.boundingBox())!.height).toBeGreaterThan(collapsed);
  await less.click();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect.poll(async () => (await summary.boundingBox())!.height).toBe(collapsed);

  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  const failures = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: typeof import("axe-core") }).axe;
    const result = await axe.run(document, { runOnly: ["color-contrast"] });
    return result.violations.map(({ id, nodes }) => ({ id, nodes: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })) }));
  });
  expect(failures).toEqual([]);
});

test("the page glow does not fade the text in the middle of the gallery", async ({ page }) => {
  await goOffline(page);
  for (const size of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await page.goto("./");
    await expect(page.locator("input.search")).toBeVisible(); // the app, not the page as it was built
    const summary = page.locator("#gallery-summary");
    await expect(summary).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await paintedContrast(summary), `${size.width}px`).toBeGreaterThanOrEqual(4.5);
  }
});
