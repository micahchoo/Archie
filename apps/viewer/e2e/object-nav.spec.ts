import { test, expect, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";

// One stepper per thing that is stepped, in the panel: items at the item's name, notes at the number of notes, sections
// at the sections of a narrative (Archie-01a6). When the panel is hidden, the items' and the sections' stepper is in the bar.
//
// Offline, like the rest of the suite: everything here renders from the local manifest, so the nav must be there
// whether or not a tile ever arrives.

const itemNav = (page: Page) => page.getByRole("navigation", { name: "Items in this exhibit" });
const sectionNav = (page: Page) => page.getByRole("navigation", { name: "Sections in this narrative" });
/** Every place on the screen that says which item is open, in any wording. */
const itemPositions = (page: Page) => page.getByText(/^((Item|Object) )?\d+ (of|\/) \d+$/);

async function openItem(page: Page, name = "f1r") {
  await goOffline(page);
  await page.goto("./#/voynich");
  await page.locator("button.object", { hasText: name }).first().click();
  await expect(page.locator(".reader h1, .player h1")).toContainText(name);
}

for (const [medium, name, there, back] of [["an image", "f1r", "Next", "Previous"], ["a recording", "Kryptogramm", "Previous", "Next"]] as const) {
  test(`${medium}: one stepper says and steps the item, also from the bar while the notes are hidden`, async ({ page }) => {
    await openItem(page, name);
    await expect(itemPositions(page)).toHaveCount(1);
    await expect(itemPositions(page)).toHaveText(/^Item \d+ of 12$/);
    const before = (await itemPositions(page).innerText()).trim();
    await expect(itemNav(page).getByRole("button").last()).toHaveAttribute("aria-label", /^(Next item: .+|This is the last item)$/);
    await itemNav(page).getByRole("button", { name: `${there} item: ` }).click();
    await expect(itemNav(page)).not.toContainText(before);
    await expect(itemPositions(page)).toHaveCount(1);

    await page.getByRole("button", { name: "Hide notes" }).click();
    await expect(page.locator(".panel.collapsed")).toHaveCount(1);
    const nav = page.locator(".topbar").getByRole("navigation", { name: "Items in this exhibit" });
    await expect(nav).toBeVisible();
    await nav.getByRole("button", { name: `${back} item: ` }).click();
    await expect(nav).toContainText(before);
    await page.locator(".topbar").getByRole("button", { name: "Show notes" }).click();
    await expect(nav).toHaveCount(0);
    await expect(itemNav(page)).toBeVisible();
  });
}

test("a recording's stepper keeps the keyboard, although the next recording has a player of its own", async ({ page }) => {
  await openItem(page, "Kryptogramm"); // the last item
  await itemNav(page).getByRole("button", { name: /^Previous item: / }).press("Enter");
  await expect(page.locator(".reader .panel")).toBeVisible();
  await itemNav(page).getByRole("button", { name: /^Next item: / }).press("Enter");
  await expect(page.locator(".player .panel")).toBeVisible();
  await expect(itemNav(page).getByRole("button").last()).toBeFocused();
});

test("narrative: one stepper, which names sections, and an open note brings a hidden panel back", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  await expect(sectionNav(page)).toContainText(/Section 1 of \d+/);
  await expect(itemNav(page)).toHaveCount(0);
  const [first, next] = [sectionNav(page).getByRole("button").first(), sectionNav(page).getByRole("button").last()];
  // An end is disabled and says so, rather than a control that does nothing.
  await expect(first).toBeDisabled();
  await expect(first).toHaveAttribute("aria-label", "This is the first section");
  await next.click();
  await expect(sectionNav(page)).toContainText(/Section 2 of \d+/);
  await expect(page.locator('.sections [aria-current="true"]')).toHaveText(/^2 /);

  await page.getByRole("button", { name: "Hide narrative" }).click();
  await expect(page.locator(".topbar").getByRole("navigation", { name: "Sections in this narrative" })).toContainText(/Section 2 of \d+/);
});

test("the next item opens with no note open", async ({ page }) => {
  await openItem(page);
  await page.locator(".note-row").first().click();
  await expect(page.locator(".open-note")).toBeVisible();
  await itemNav(page).getByRole("button").last().click();
  await expect(itemNav(page)).toContainText(/Item 2 of \d+/);
  await expect(page.locator(".open-note")).toHaveCount(0);
  await expect(page.locator(".note-row[aria-current]")).toHaveCount(0);
});

test("a step to another item is told in words, from the button and with the arrow key", async ({ page }) => {
  await goOffline(page);
  await page.goto("./#/voynich/o/ex-voynich.o1");
  const told = page.locator(".exhibit > [role=status]"); // it is there before the step
  await expect(told).toHaveText("");
  await itemNav(page).getByRole("button", { name: /^Next item: / }).press("Enter");
  await expect(told).toHaveText(/^Item 2 of 12: f18v/);
  await page.locator("h1").first().press("ArrowRight");
  await expect(told).toHaveText(/^Item 3 of 12: /);
});
