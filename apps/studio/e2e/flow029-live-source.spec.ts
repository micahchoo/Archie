import { test, expect } from "@playwright/test";

// Studio and Viewer must share one origin, which this suite's Studio-only server cannot give. Start
// `pnpm dev` and set ARCHIE_FRONT_DOOR_URL (for example http://localhost:5173) to run this test.
const FRONT_DOOR = process.env.ARCHIE_FRONT_DOOR_URL;
test.skip(!FRONT_DOOR, "needs the front door and Viewer: set ARCHIE_FRONT_DOOR_URL");

test.setTimeout(90_000);

test("FLOW-029 shows saved Studio work in the same-origin Viewer live source", async ({ page, context }) => {
  const note = `Live source note ${Date.now()}`;
  await page.goto(`${FRONT_DOOR}/studio/#/voynich-rosettes/o/ex-voynich.o9`);
  await expect(page.getByRole("navigation", { name: "Exhibit objects" })).toBeVisible();
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(/voynich-rosettes-copy/);
  await page.goto(`${FRONT_DOOR}/studio/#/voynich-rosettes-copy/o/ex-voynich.o9`);
  await expect(page.getByRole("navigation", { name: "Exhibit objects" })).toBeVisible();
  await page.getByRole("button", { name: /Whole image/ }).click();
  const comment = page.locator(".note-editor-region").getByRole("textbox").first();
  await expect(comment).toBeVisible();
  await comment.fill(note);
  await comment.blur();
  await expect(comment).toHaveValue(note); // the open card does not say the text again
  await page.waitForTimeout(1_000); // texts written in one go are one step for Undo
  await comment.fill("Taken back again");
  await comment.blur();
  await page.waitForTimeout(1_500); // stored
  await page.getByRole("button", { name: "Undo note change" }).click();
  await expect(comment).toHaveValue(note);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("combobox", { name: "View media items as" })).toBeVisible();
  await page.waitForTimeout(2_000);

  const viewer = await context.newPage();
  await viewer.goto(`${FRONT_DOOR}/viewer/`);
  await viewer.waitForTimeout(3_000);
  const exhibit = viewer.getByText(/The Rosettes \(copy\)/).first();
  await expect(exhibit).toBeVisible({ timeout: 30_000 });
  await exhibit.click();
  await viewer.waitForTimeout(2_000);
  await expect(viewer.getByText(note, { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(viewer.getByText("Taken back again")).toHaveCount(0);
});
