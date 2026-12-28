import { test, expect, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";

// One stepper per thing that is stepped. The top bar steps the items of an exhibit, for an image and for a
// recording; the narrative's canvas bar steps sections (Archie-01a6). Both stay when the panel is hidden.
//
// Offline, like the rest of the suite: the item list, the section spine and the bars all render from the
// local manifest, so the nav must be there whether or not a tile ever arrives.

const itemNavLandmarks = (page: Page) => page.locator('nav[aria-label="Items in this exhibit"]');
/** Every place on the screen that says which item is open, in any wording. */
const itemPositions = (page: Page) => page.getByText(/^((Item|Object) )?\d+ (of|\/) \d+$/);

/** Collapse (or re-show) a reader's aside through its real control, as a reader would. */
async function toggleAside(page: Page, label: string) {
  const btn = page.locator(`button.collapse[aria-label="Hide ${label}"], button.collapse[aria-label="Show ${label}"]`);
  await expect(btn).toBeVisible();
  await btn.click();
}

async function openGridObject(page: Page) {
  await goOffline(page);
  await page.goto("./#/voynich");
  await page.locator("button.object").first().click();
  await expect(page.locator("button.frame").first()).toBeVisible();
}

async function openNarrative(page: Page) {
  await goOffline(page);
  await page.goto("./#/voynich-reading");
  await expect(page.locator(".num").first()).toBeVisible();
}

test.describe("the nav is present in BOTH sidebar states (V65's discoverability half)", () => {
  test("narrative: the nav and an open note are there with the spine open, then collapsed", async ({ page }) => {
    await openNarrative(page);
    const nav = page.locator(".canvas-dock").getByRole("navigation", { name: "Sections in this narrative" });

    await expect(nav).toBeVisible();
    await expect(nav.locator(".cn-pos")).toHaveText(/^Section \d+ of \d+$/);
    // One landmark, and it names sections: this reader steps sections, not items.
    await expect(page.locator('nav[aria-label="Sections in this narrative"]')).toHaveCount(1);
    await expect(itemNavLandmarks(page)).toHaveCount(0);

    // A note opened from the narrative's own list. That list is the only way to a note besides its mark.
    await page.locator(".pane-toggle button", { hasText: /Notes/ }).click();
    await page.locator(".notes-list li button").first().click();
    await expect(page.locator(".note-pop")).toBeVisible();

    await toggleAside(page, "narrative");
    await expect(page.locator("aside.collapsed")).toHaveCount(1);
    await expect(nav).toBeVisible();
    await expect(nav.locator(".cn-pos")).toHaveText(/^Section \d+ of \d+$/);
    await expect(page.locator(".note-pop")).toBeVisible();
    await expect(page.locator(".note-pop").getByText(/^(Section|Item) /)).toHaveCount(0); // the card steps only notes
  });
});

test.describe("the nav actually steps the thing it names", () => {
  test("grid reader: forward then back returns to the same object", async ({ page }) => {
    await openGridObject(page);
    const pos = page.locator(".canvas-nav .cn-pos");
    const start = await pos.innerText();
    // Prev and next name their DESTINATION, and name the unit when there is none left.
    await expect(page.locator(".canvas-nav .cn-step").last()).toHaveAttribute("aria-label", /^(Next item: .+|This is the last item)$/);
    await page.locator(".canvas-nav .cn-step").last().click();
    await expect(pos).not.toHaveText(start);
    await page.locator(".canvas-nav .cn-step").first().click();
    await expect(pos).toHaveText(start);
  });

  test("narrative: stepping moves the spine's own position indicator too", async ({ page }) => {
    // The spine eyebrow and the canvas nav are two readouts of one index — V23 is exactly the class of
    // bug where two such readouts drift. Assert they move together, not merely that each exists.
    await openNarrative(page);
    const navPos = page.locator(".canvas-nav .cn-pos");
    const spinePos = page.locator(".spine-pos");
    await expect(navPos).toHaveText(/^Section 1 of \d+$/);
    // An end is disabled and says so, rather than a control that does nothing.
    const first = page.locator(".canvas-nav .cn-step").first();
    await expect(first).toBeDisabled();
    await expect(first).toHaveAttribute("aria-label", "This is the first section");
    await page.locator(".canvas-nav .cn-step").last().click();
    await expect(navPos).toHaveText(/^Section 2 of \d+$/);
    // Compared case-insensitively: the spine eyebrow is uppercased by its chrome voice, the canvas
    // pill is not. The WORD SEQUENCE is what must agree — that both say "Section 2 of 6" and not
    // "Section 2 of 6" beside "2 / 6". Casing is each surface's own typography.
    const norm = (s: string) => s.replace(/^·\s*/, "").trim().toLowerCase();
    expect(norm(await spinePos.innerText())).toBe(norm(await navPos.innerText()));
  });
});

test.describe("the open note and the nav do not touch each other", () => {
  test("grid reader: the card outlives a collapsed sidebar, and stepping to the next object closes it", async ({ page }) => {
    await openGridObject(page);
    const card = page.locator(".note-pop");
    await page.locator("aside li button").first().click();
    await expect(card).toBeVisible();
    await toggleAside(page, "notes");
    await expect(card).toBeVisible();
    await expect(card.getByText(/^(Section|Item) \d/)).toHaveCount(0); // the card steps only notes

    // The next object opens with no note open on the reader's behalf. A nav control whose effect depends
    // on whether a note happens to be open behaves differently for reasons the reader cannot see.
    await page.locator(".topbar .cn-step").last().click();
    await expect(page.locator(".topbar .cn-pos")).toHaveText(/^Item 2 of \d+$/);
    await expect(card).toHaveCount(0);
    await expect(page.locator("aside li button[aria-current]")).toHaveCount(0);
  });
});

test.describe("one item stepper, in the same place for every medium", () => {
  for (const [medium, name] of [["an image", "f1r"], ["a recording", "Kryptogramm"]] as const) {
    test(`${medium}: the top bar says and steps the item, and nothing repeats it`, async ({ page }) => {
      await goOffline(page);
      await page.goto("./#/voynich");
      await page.locator("button.object", { hasText: name }).first().click();
      await expect(page.locator("aside .object-nav button.overview")).toBeVisible(); // the reader is up

      const nav = page.locator(".topbar").getByRole("navigation", { name: "Items in this exhibit" });
      await expect(itemPositions(page)).toHaveCount(1);
      await expect(itemPositions(page)).toHaveText(/^Item \d+ of 12$/);
      await expect(itemNavLandmarks(page)).toHaveCount(1);
      const before = await nav.innerText();
      const step = nav.getByRole("button", { name: /^(Next|Previous) item: / }).last();
      await step.click();
      await expect(nav).not.toHaveText(before);
      await expect(itemPositions(page)).toHaveCount(1);
    });
  }

  test("the stepper stays when the notes are hidden, and the footer is not a second landmark", async ({ page }) => {
    await openGridObject(page);
    const backUp = page.locator("aside .object-nav button.overview");
    await expect(backUp).toBeVisible();
    expect(await backUp.evaluate((el) => !!el.closest("nav"))).toBe(false);
    // The way up is already inside a landmark, so the footer does not need one.
    const crumbs = page.locator('nav[aria-label="Breadcrumb"]');
    await expect(crumbs).toHaveCount(1);
    await expect(crumbs.locator("button.crumb-link, a")).not.toHaveCount(0);

    await toggleAside(page, "notes");
    await expect(page.locator("aside.collapsed")).toHaveCount(1);
    await expect(itemNavLandmarks(page)).toBeVisible();
    await expect(itemPositions(page)).toHaveText(/^Item 1 of 12$/);
  });
});
