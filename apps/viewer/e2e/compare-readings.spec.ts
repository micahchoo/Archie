import { expect, test } from "@playwright/test";
import { goOffline, openPainted } from "./offline.js";

// Two readings of one picture, side by side (ADR-0007, amendment of 2026-12-28). `screenshots` has local pictures, so
// the marks are really drawn.

test("a visit prefers no reading, and two can be compared by colour, by shape and by number", async ({ page }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  const readings = page.getByRole("radiogroup", { name: "Readings of this source" });
  await expect(readings.getByRole("radio", { checked: true })).toHaveText(/^General notes/);

  await page.getByRole("button", { name: "Compare two readings" }).click();
  const [first, second] = [page.getByLabel("First reading"), page.getByLabel("Second reading")];
  await first.selectOption({ label: "Studio" });
  await second.selectOption({ label: "Power" });
  await expect(page.getByText("These two have no note on the same place here.")).toBeVisible();
  const groups = page.locator(".notes-list");
  await expect(groups).toHaveCount(2);

  // The mark on the picture and the row in the list carry the same sign.
  const signs = (selector: string) => page.locator(selector).evaluateAll((all) => all.map((el) => {
    const plate = el.querySelector("path")!;
    return { number: el.querySelector("text")!.textContent, colour: plate.getAttribute("stroke")!.toLowerCase(), shape: plate.getAttribute("d") };
  }).sort((a, b) => Number(a.number) - Number(b.number)));
  const rows = await signs(".note-row .note-mark");
  const marks = await signs(".archie-pin");
  expect(marks.length).toBeGreaterThan(1);
  for (const mark of marks) expect(rows).toContainEqual(mark);
  expect(new Set(rows.map((r) => r.colour)).size).toBe(2);
  expect(new Set(rows.map((r) => r.shape)).size).toBe(2);

  await page.getByRole("button", { name: "Stop comparing" }).click();
  await readings.getByRole("radio", { name: /^General notes/ }).click();
  await expect(page.locator(".archie-pin")).toHaveCount(0); // this picture has no general notes
  await expect(page.locator(".note-row")).toHaveCount(0);
});

test("a click on a number opens its note, and the words come to the keyboard", async ({ page }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  await page.getByRole("radio").nth(1).click();
  const pin = page.locator(".archie-pin").last();
  const number = await pin.textContent();
  await page.waitForTimeout(500); // the camera is at rest
  const at = (await pin.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(page.locator(".note-row[aria-expanded=true] text")).toHaveText(number!);
});
