import { test, expect, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-01a6 (V65; materially reduces V23) — object/section nav belongs in the canvas chrome.
//
// The ticket asks for FOUR states: both reading modes × sidebar open and collapsed. That count is the
// finding, not a thoroughness ritual. Before this, the grid reader's real object stepper lived inside
// the collapsible aside and vanished with it, and a substitute stepper had grown into the NOTE CARD
// that appeared only in the collapsed state — so of the four states, no single control was present in
// more than two, and the one that was present in the collapsed pair stepped a noun its container did
// not own. Asserting one state would have passed against the broken build.
//
// Offline, like the rest of the suite: the object list, the section spine and the canvas chrome all
// render from the local manifest, so the nav must be there whether or not a tile ever arrives.

const objectNavLandmarks = (page: Page) => page.locator('nav[aria-label="Objects in this exhibit"]');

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

/**
 * The Showroom Sampler's object grid — the multi-object exhibit that carries video, audio AND image
 * objects (fixtures/sampler.ts), i.e. the only seed where the AV reader has siblings to step.
 *
 * The `toBeVisible` is load-bearing, not defensive politeness: `Locator.count()` does NOT auto-wait,
 * so counting straight after `goto` reads 0 against an island that has not hydrated yet. That is how
 * a first draft of these AV tests "passed" — one skipped itself on `n < 2` and the other reported
 * "no AV object in the sampler", both while the sampler was sitting there perfectly fine.
 */
async function openSamplerGrid(page: Page) {
  await page.goto("./#/sampler");
  const cards = page.locator("button.object");
  await expect(cards.first()).toBeVisible();
  return cards;
}

/** Walk the sampler grid to the first object on the AV surface, and return its sidebar stepper. */
async function openFirstAvObject(page: Page) {
  await goOffline(page);
  const cards = await openSamplerGrid(page);
  const n = await cards.count();
  expect(n, "the sampler is no longer multi-object — this gate has lost its subject").toBeGreaterThan(1);
  for (let i = 0; i < n; i++) {
    await openSamplerGrid(page);
    await cards.nth(i).click();
    await expect(page.locator("aside")).toBeVisible(); // the reader surface mounted
    const stepper = page.locator("aside .object-nav .stepper");
    if ((await stepper.count()) > 0) return stepper;
  }
  throw new Error("no AV object in the sampler — the fixture no longer exercises this");
}

test.describe("the nav is present in BOTH sidebar states (V65's discoverability half)", () => {
  test("narrative: the nav and an open note are there with the spine open, then collapsed", async ({ page }) => {
    await openNarrative(page);
    const nav = page.locator(".canvas-nav");

    await expect(nav).toBeVisible();
    expect(await nav.evaluate((e) => !!e.closest(".canvas-dock"))).toBe(true);
    await expect(page.locator(".canvas-nav .cn-pos")).toHaveText(/^Section \d+ of \d+$/);
    // One landmark, and it names sections: this reader steps sections, not objects.
    await expect(page.locator('nav[aria-label="Sections in this narrative"]')).toHaveCount(1);
    await expect(objectNavLandmarks(page)).toHaveCount(0);

    // A note opened from the narrative's own list. That list is the only way to a note besides its mark.
    await page.locator(".pane-toggle button", { hasText: /Notes/ }).click();
    await page.locator(".notes-list li button").first().click();
    await expect(page.locator(".note-pop")).toBeVisible();

    await toggleAside(page, "narrative");
    await expect(page.locator("aside.collapsed")).toHaveCount(1);
    await expect(nav).toBeVisible();
    await expect(page.locator(".canvas-nav .cn-pos")).toHaveText(/^Section \d+ of \d+$/);
    await expect(page.locator(".note-pop")).toBeVisible();
    await expect(page.locator(".note-pop nav")).toHaveCount(0);
  });
});

test.describe("the nav actually steps the thing it names", () => {
  test("grid reader: forward then back returns to the same object", async ({ page }) => {
    await openGridObject(page);
    const pos = page.locator(".canvas-nav .cn-pos");
    const start = await pos.innerText();
    // Prev and next name their DESTINATION, and name the unit when there is none left.
    await expect(page.locator(".canvas-nav .cn-step").last()).toHaveAttribute("aria-label", /^(Next object: .+|This is the last object)$/);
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
    await expect(page.locator(".note-pop nav")).toHaveCount(0); // nothing inside the card navigates

    // The next object opens with no note open on the reader's behalf. A nav control whose effect depends
    // on whether a note happens to be open behaves differently for reasons the reader cannot see.
    await page.locator(".canvas-nav .cn-step").last().click();
    await expect(page.locator(".canvas-nav .cn-pos")).toHaveText(/^Object 2 of \d+$/);
    await expect(card).toHaveCount(0);
    await expect(page.locator("aside li button[aria-current]")).toHaveCount(0);
  });
});

test.describe("EXACTLY ONE object-nav landmark, on every surface", () => {
  // The landmark question this slice actually raises. The `"Objects in this exhibit"` name did not
  // disappear when the stepper left the aside — it MIGRATED to `.canvas-nav`. The failure mode to
  // guard is therefore not absence but DUPLICATION: two landmarks with the same name make a
  // screen-reader user rotoring by landmark visit both to find which one steps objects. Landmark
  // roles and accessible names are invisible to svelte-check and to `tsc`, so this is the only gate.
  test("grid reader: one, and it is the canvas nav — in BOTH sidebar states", async ({ page }) => {
    await openGridObject(page);
    const nav = page.locator(".canvas-nav");
    const position = page.locator(".canvas-nav .cn-pos");
    await expect(nav).toBeVisible();
    await expect(position).toHaveText(/^Object \d+ of \d+$/);
    // It belongs to the canvas's own chrome row (ADR-0019), not to the sidebar, which steps nothing here.
    expect(await nav.evaluate((e) => !!e.closest(".canvas-dock"))).toBe(true);
    await expect(page.locator("aside .stepper")).toHaveCount(0);
    await expect(objectNavLandmarks(page)).toHaveCount(1);
    expect(await objectNavLandmarks(page).evaluate((e) => e.classList.contains("canvas-nav"))).toBe(true);
    // The aside footer is deliberately NOT a landmark. Asserted as node containment rather than by
    // name: a name-based check here is worthless, because `.canvas-nav` carries the very same name and
    // satisfies it from outside the sidebar. (Measured — the name-based form is green either way.)
    const backUp = page.locator("aside .object-nav button.overview");
    await expect(backUp).toBeVisible();
    expect(await backUp.evaluate((el) => !!el.closest("nav"))).toBe(false);
    // …and the reason that is acceptable rather than a loss: the way up is ALREADY inside a landmark.
    // This is the load-bearing half — without it, "it's covered elsewhere" is an assumption.
    const crumbs = page.locator('nav[aria-label="Breadcrumb"]');
    await expect(crumbs).toHaveCount(1);
    await expect(crumbs.locator("button.crumb-link, a")).not.toHaveCount(0);

    await toggleAside(page, "notes");
    await expect(page.locator("aside.collapsed")).toHaveCount(1);
    await expect(objectNavLandmarks(page)).toHaveCount(1);
    await expect(nav).toBeVisible(); // the state the old stepper disappeared in
    await expect(position).toHaveText(/^Object \d+ of \d+$/);
  });
});

test.describe("the AV path keeps its stepper — the opt-in this slice's argument rests on", () => {
  test("an AV object in a multi-object exhibit can still reach its siblings", async ({ page }) => {
    // MediaPlayer is the sanctioned (and only) opter into SidebarObjectNav's stepper: an AV object has
    // no canvas chrome for the nav to live in, so deleting it there would strand an AV reader with no
    // way to the next object at all. That claim had no gate; this is it.
    const stepper = await openFirstAvObject(page);
    // The AV surface has NO canvas nav, so the sidebar one must exist, and it carries the landmark's name.
    await expect(page.locator(".canvas-nav")).toHaveCount(0);
    await expect(objectNavLandmarks(page)).toHaveCount(1);
    await expect(objectNavLandmarks(page)).toHaveClass(/\bstepper\b/);
    const pos = stepper.locator(".pos");
    await expect(pos).toHaveText(/^Object \d+ of \d+$/); // same wording as the canvas nav
    const before = await pos.innerText();
    // Step in whichever direction is live, so the assertion holds whether the AV object the walk
    // landed on is first, middle or last. A `test.skip` on "last sibling" would quietly stop
    // exercising the navigation on the day the fixture's object order changed.
    const next = stepper.locator("button.step").last();
    const prev = stepper.locator("button.step").first();
    const live = (await next.isDisabled()) ? prev : next;
    await expect(live).toBeEnabled(); // a 1-object list would fail here, and should
    await live.click();
    await expect(pos).not.toHaveText(before); // it really navigates, not just renders
  });
});
