// The reader on a phone, at a high zoom and in strong contrast: each control is there, and what is chosen can be seen.
import { expect, test, type Page } from "@playwright/test";
import { goOffline, openPainted } from "./offline.js";

const phone = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

test("in strong contrast the chosen view of the front page has a line that the other one has not", async ({ page }) => {
  await goOffline(page);
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("./");
  const views = page.getByRole("group", { name: "Gallery view" }).getByRole("button");
  await expect(views).toHaveCount(2);
  const lines = () => views.evaluateAll((all) => all.map((b) => { const s = getComputedStyle(b); return s.borderBottomColor !== getComputedStyle(b.closest(".toolbar")!).backgroundColor; }));
  expect(await lines()).toEqual([true, false]);
  await views.nth(1).press("Enter");
  expect(await lines()).toEqual([false, true]);
});

for (const width of [320, 390, 700])
  test(`a picture can be made larger and smaller with a button at a width of ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 700 });
    await goOffline(page);
    await openPainted(page, "screenshots/o/o4");
    const [nearer, back] = [page.getByRole("button", { name: "Zoom in" }), page.getByRole("button", { name: "Zoom out" })];
    await expect(back).toHaveAttribute("aria-disabled", "true");
    await nearer.press("Enter");
    await expect(back).toHaveAttribute("aria-disabled", "false");
    await back.press("Enter");
    await expect(back).toHaveAttribute("aria-disabled", "true");
    // The bar holds all of its controls: nothing is outside the screen or over another.
    const boxes = await page.locator(".topbar :is(a, button):visible").evaluateAll((all) => all.map((el) => { const r = el.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom }; }));
    for (const [i, a] of boxes.entries()) {
      expect(a.l >= 0 && a.r <= width).toBe(true);
      for (const b of boxes.slice(i + 1)) expect(a.r <= b.l + 0.5 || b.r <= a.l + 0.5 || a.b <= b.t + 0.5 || b.b <= a.t + 0.5).toBe(true);
    }
  });

test.describe("on a phone", () => {
  test.use(phone);
  const inPane = (page: Page, selector: string) => page.locator(selector).first().evaluate((el) => {
    let pane = el.parentElement!;
    while (!/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement!;
    const box = el.getBoundingClientRect(), view = pane.getBoundingClientRect();
    return box.top >= view.top - 1 && box.top + Math.min(box.height, 60) <= Math.min(view.bottom, innerHeight) + 1;
  });

  test("Compare two readings leaves its own controls in view, with the first of the two notes", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich-reading/o/ex-voynich.o5");
    await page.getByRole("button", { name: "Compare two readings" }).tap();
    await expect(page.locator(".note-row[aria-expanded=true]").first()).toBeVisible();
    for (const what of [".sides select", ".compare", ".notes-list li.open"]) await expect.poll(() => inPane(page, what), what).toBe(true);
  });

  test("a field has letters of 16 px, so that Safari does not zoom the page", async ({ page }) => {
    await goOffline(page);
    const small = () => page.locator(":is(input, select, textarea):visible").evaluateAll((all) => all.filter((el) => parseFloat(getComputedStyle(el).fontSize) < 16).map((el) => el.getAttribute("aria-label")));
    await page.goto("./");
    await expect(page.getByRole("searchbox")).toBeVisible();
    expect(await small()).toEqual([]);
    await page.goto("./#/voynich/notes");
    await expect(page.getByLabel("Show notes of")).toBeVisible();
    expect(await small()).toEqual([]);
    await page.goto("./#/voynich-reading/o/ex-voynich.o5");
    await page.getByRole("button", { name: "Compare two readings" }).tap();
    expect(await small()).toEqual([]);
    await page.getByRole("button", { name: "Search notes" }).tap();
    await expect(page.getByRole("searchbox", { name: "Search notes and tags" })).toBeVisible();
    expect(await small()).toEqual([]);
  });
});
