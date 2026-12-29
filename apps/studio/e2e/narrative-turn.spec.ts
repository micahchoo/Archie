import { expect, test, type Page } from "@playwright/test";

// The section at work changes when the author goes to another one. A window with another size moves the text, and that is
// nobody's scroll.
const WIDE = { width: 1280, height: 720 }, PHONE = { width: 390, height: 844 }, TURNED = { width: 844, height: 390 };
const settle = (page: Page) => page.waitForTimeout(500); // a wrong section comes later, and nothing says that none will

/** How much of section `n` is on the screen, in px. */
const seen = (page: Page, n: number) => page.getByRole("article", { name: new RegExp(`^Section ${n}: `) }).evaluate((el) => {
  const box = el.getBoundingClientRect(), text = el.closest(".text")!.getBoundingClientRect();
  return Math.min(box.bottom, text.bottom, innerHeight) - Math.max(box.top, text.top, 0);
});

for (const [name, sizes] of [["a laptop", [WIDE, { width: 1280, height: 400 }, { width: 800, height: 720 }, PHONE, WIDE]], ["a phone", [PHONE, TURNED, PHONE, { width: 600, height: 844 }, PHONE]]] as const)
  test(`${name}: the section that the author scrolled to stays when the window changes`, async ({ page }) => {
    await page.setViewportSize(sizes[0]);
    await page.goto("/studio/#/voynich-reading/narrative");
    await expect(page.getByRole("article", { name: /^Section 1: / })).toBeVisible();
    await settle(page);
    const text = (await page.locator(".text").boundingBox())!;
    await page.mouse.move(text.x + text.width / 2, 300);
    const number = async () => Number(/\/s\/s(\d+)/.exec(page.url())?.[1] ?? 1);
    for (let i = 0; i < 40 && await number() !== 3; i++) { await page.mouse.wheel(0, 60); await page.waitForTimeout(220); }
    expect(await number()).toBe(3);
    for (const size of sizes.slice(1)) {
      await page.setViewportSize(size);
      await settle(page);
      expect.soft(await number(), `${size.width} by ${size.height}`).toBe(3);
      expect.soft(await seen(page, 3), `${size.width} by ${size.height}: on the screen`).toBeGreaterThan(60);
    }
    await page.mouse.wheel(0, 20_000);
    await expect.poll(number, "the next scroll is the author's").toBe(6);
  });
