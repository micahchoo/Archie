import { expect, test, type Page } from "@playwright/test";
import { goOffline, openPainted } from "./offline.js";

// Two readings of one picture, side by side (ADR-0007, amendment of 2026-12-28). `screenshots` has local pictures, so
// the marks are really drawn.

/** As a visitor opens a link. A page that is open already would write its own choice into the address before a reload. */
async function openFresh(page: Page, link: string) {
  await page.goto("about:blank");
  await page.goto(link);
}

test("a visit prefers no reading, and two can be compared by colour, by shape and by number", async ({ page }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  const readings = page.getByRole("radiogroup", { name: "Readings of this source" });
  await expect(readings.getByRole("radio", { checked: true })).toHaveText(/^General notes/);

  await page.getByRole("button", { name: "Compare two readings" }).click();
  const [first, second] = [page.getByLabel("First reading"), page.getByLabel("Second reading")];
  await first.selectOption({ label: "Studio" });
  await second.selectOption({ label: "Power" });
  await expect(page.getByText("These two have no notes on exactly the same place here.")).toBeVisible();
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

test("an item whose notes are all of one reading shows them, and the address and Back keep to what was chosen", async ({ page }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o6");
  const count = page.locator(".notes-head .count");
  const checked = page.getByRole("radio", { checked: true });
  await expect(count).toHaveText("4 notes");
  await expect(checked).toHaveText(/^Studio/);
  await expect(page).toHaveURL(/#\/screenshots\/o\/o6$/);

  await page.locator("button.note-row").first().click();
  await expect(page).toHaveURL(/#\/screenshots\/a\/[^/?]+$/);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/#\/screenshots\/o\/o6$/);
  await page.getByRole("radio", { name: /^General notes/ }).click();
  await expect(count).toHaveText("No general notes on this item");
  await page.goto("./#/screenshots/o/o4"); // two readings: none is preferred
  await expect(checked).toHaveText(/^General notes/);
  await page.goBack();
  await expect(page).toHaveURL(/#\/screenshots\/o\/o6$/);
  await expect(checked).toHaveCount(1);
});

test("an arrow key on the readings chooses a reading, and the picture stays", async ({ page }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  const readings = page.getByRole("radiogroup", { name: "Readings of this source" }).getByRole("radio");
  for (let i = 0; i < 40 && !(await readings.first().evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(readings.first()).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(readings.nth(1)).toBeFocused();
  await expect(readings.nth(1)).toBeChecked();
  await expect(page).toHaveURL(/#\/screenshots\/o\/o4\?reading=[^&]+$/);
  await page.keyboard.press("Tab"); // one stop for all of them
  await expect(page.getByRole("button", { name: "Compare two readings" })).toBeFocused();
});

test("a link keeps the reading that is chosen, and says what else it opens", async ({ page, context }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  await page.getByRole("radio", { name: /^Studio/ }).click();
  const notes = await page.locator(".note-row .words").allTextContents();
  await page.getByRole("button", { name: "Share" }).click();
  await expect(page.getByRole("dialog")).toContainText("It opens the whole picture, not the part that you zoomed to.");
  const link = await page.getByRole("textbox", { name: "Link" }).inputValue();

  const other = await context.newPage();
  await goOffline(other);
  await other.goto(link);
  await expect(other.getByRole("radio", { checked: true })).toHaveText(/^Studio/);
  await expect(other.locator(".note-row .words")).toHaveText(notes);
  // A note of the reading says it by itself.
  await other.locator(".note-row").first().click();
  await expect(other).toHaveURL(/\/a\/[^?]+$/);
  // Back to the general notes: the address says nothing of a reading.
  await other.locator(".note-row[aria-expanded=true]").click();
  await other.getByRole("radio", { name: /^General notes/ }).click();
  await expect(other).toHaveURL(/#\/screenshots\/o\/o4$/);

  // A reading that is not here any more: the item opens as for each visitor.
  await openFresh(other, link.replace(/reading=[^&]*/, "reading=gone"));
  await expect(other.getByRole("radio", { checked: true })).toHaveText(/^General notes/);
});

test("a link that is copied from a comparison opens the same comparison", async ({ page, context }) => {
  await goOffline(page);
  await openPainted(page, "screenshots/o/o4");
  await page.getByRole("button", { name: "Compare two readings" }).click();
  await page.getByLabel("First reading").selectOption({ label: "Studio" });
  await page.getByLabel("Second reading").selectOption({ label: "Power" });
  const sides = (p: typeof page) => p.getByRole("group", { name: "Readings to compare" }).locator("select").evaluateAll((all) => all.map((s) => (s as HTMLSelectElement).selectedOptions[0]!.text));
  const groups = await page.locator(".notes-list").allTextContents();
  await page.getByRole("button", { name: "Share" }).click();
  const link = await page.getByRole("textbox", { name: "Link" }).inputValue();

  const other = await context.newPage();
  await goOffline(other);
  await other.goto(link);
  await expect(other.getByRole("button", { name: "Stop comparing" })).toBeVisible();
  expect(await sides(other)).toEqual(["Studio", "Power"]);
  await expect(other.locator(".notes-list")).toHaveText(groups);
  // A note that is open keeps it too, and the address says when it ends.
  await other.locator(".note-row").first().click();
  await expect(other).toHaveURL(/\/a\/.*compare=/);
  await other.reload();
  await expect(other.locator(".note-row[aria-expanded=true]")).toHaveCount(1);
  expect(await sides(other)).toEqual(["Studio", "Power"]);
  await other.getByRole("button", { name: "Stop comparing" }).click();
  await expect(other).not.toHaveURL(/compare=/);

  // A reading that is not here any more: the item opens as for each visitor.
  await openFresh(other, link.replace(/compare=[^&]*/, "compare=gone,also-gone"));
  await expect(other.getByRole("radio", { checked: true })).toHaveText(/^General notes/);
  await expect(other).not.toHaveURL(/compare=/);

  // An address with both: the comparison, and the one reading when the comparison is not here any more.
  const power = /compare=[^,]+,([^&]+)/.exec(link)![1]!;
  await openFresh(other, `${link}&reading=${power}`);
  await expect(other.getByRole("button", { name: "Stop comparing" })).toBeVisible();
  expect(await sides(other)).toEqual(["Studio", "Power"]);
  await openFresh(other, link.replace(/compare=[^&]*/, `compare=gone,also-gone&reading=${power}`));
  await expect(other.getByRole("radio", { checked: true })).toHaveText(/^Power/);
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
