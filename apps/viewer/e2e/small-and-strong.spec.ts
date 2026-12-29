// The reader on a phone, at a high zoom and in strong contrast: each control is there, and what is chosen can be seen.
import { expect, test } from "@playwright/test";
import { goOffline } from "./offline.js";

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

