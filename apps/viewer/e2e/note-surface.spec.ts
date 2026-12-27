import { test, expect, type Locator, type Page } from "@playwright/test";
import { goOffline, openFirstNote, openSheet } from "./offline.js";

// Archie-dbbc (V60/V64) — one note surface.
//
// V60 counted the note on screen: TWICE on select, THREE times on expand. V64 measured the third copy
// carrying LESS than the first — the reading sheet was labelled the bare literal "Note" while the card
// it expanded from said "Note — Herbal, f1r", so asking to see more of a note lost the answer to which
// note it was. The fix is structural (`ReadingSheet` renders `NotePopup size="sheet"`, so there is one
// content renderer), and these assertions are the things that would still be true if someone rebuilt a
// second one: a COUNT of visible copies, and an EQUALITY between the two identity strings.
//
// The equality is the load-bearing shape. Asserting "the sheet has a non-empty aria-label" passes
// against the exact defect V64 recorded — "Note" is non-empty. Only comparing it to the card's own
// name catches it.
//
// Offline, like the rest of the suite: the sidebar note path renders from the local manifest.

test.describe("only ONE note-content element is on screen at a time (V60)", () => {
  test("the sheet shows the note once, under the card's own name, and gives the card back when it closes", async ({ page }) => {
    // Measured before the fix: `.note-pop` stayed legible behind the scrim — V60's third copy. The card is
    // hidden rather than unmounted (its ⤢ is where `use:dialog` returns focus), so count what is VISIBLE.
    await openFirstNote(page);
    const card = page.locator(".note-pop");
    const bodies = page.locator(".note-body:visible");
    await expect(bodies).toHaveCount(1);
    const name = await card.getAttribute("aria-label");
    expect(name).toMatch(/^Note — .+/); // the card really carries an identity to lose
    const eyebrow = await card.locator(".np-eyebrow").textContent();
    expect(eyebrow?.trim()).toBeTruthy();

    await openSheet(page);
    await expect(bodies).toHaveCount(1);
    await expect(card).toBeHidden();
    // EQUAL to the card's, for the ear and for the eye (V64). The defect was a sheet named "Note".
    expect(await page.locator(".sheet").getAttribute("aria-label")).toBe(name);
    expect(await page.locator(".sheet .np-eyebrow").textContent()).toBe(eyebrow);

    await page.locator(".sheet-close").click();
    await expect(page.locator(".sheet")).toHaveCount(0);
    await expect(card).toBeVisible();
    await expect(bodies).toHaveCount(1);
  });
});

test.describe("one modal at a time — the sheet never stacks (Archie-dbbc review)", () => {
  /** Every element currently claiming `aria-modal="true"`, named by a stable class. */
  const openModals = (page: Page) =>
    page.evaluate(() =>
      [...document.querySelectorAll('[aria-modal="true"]')].map(
        (e) => (e.className || "").toString().split(/\s+/)[0] || e.tagName.toLowerCase(),
      ),
    );

  // Every reader mounts the same NoteOverlays (note-surface-wiring.test.ts), so one of them is driven here.
  // The rule that the sheet closes first is in note-surface.svelte.test.ts, and its tag chips are in
  // note-surface-mount.test.ts.

  /** Walk `notes` to the first that is both expandable and media-bearing, and open its sheet. */
  async function openSheetOnFirstMediaNote(page: Page, notes: Locator, where: string): Promise<void> {
    await expect(notes.first()).toBeVisible();
    const n = await notes.count();
    for (let i = 0; i < n; i++) {
      await notes.nth(i).click();
      const pop = page.locator(".note-pop");
      await expect(pop).toBeVisible();
      if ((await pop.locator("button.tile").count()) === 0) continue;
      const expand = pop.locator("button.expand");
      if ((await expand.count()) === 0) continue;
      await expand.click();
      await expect(page.locator(".sheet")).toBeVisible();
      await expect(page.locator(".sheet button.tile")).toHaveCount(1);
      return;
    }
    // NOT `test.skip`. A seed that stops carrying a note with both text and media has removed this
    // gate's subject, and that is a failure to fix, not a reason to pass.
    throw new Error(`no expandable media-bearing note on ${where} — the fixture no longer exercises the media route`);
  }

  async function openSheetOnAMediaNote(page: Page, slug: string, objectHasText: string): Promise<void> {
    await goOffline(page);
    await page.goto(`./#/${slug}`);
    const object = page.locator("button.object", { hasText: objectHasText });
    await expect(object).toHaveCount(1);
    await object.click();
    await openSheetOnFirstMediaNote(page, page.locator("aside li button, .cues li button"), `"${objectHasText}"`);
  }

  /** Open the tile inside the sheet and assert the lightbox REPLACED the sheet rather than stacking. */
  async function assertLightboxReplacesSheet(page: Page): Promise<void> {
    await page.locator(".sheet button.tile").click();
    // Wait for BOTH transitions before snapshotting: `openModals` is a one-shot `evaluate` with no
    // auto-wait, so reading it mid-transition yields a passing answer the app has not earned.
    await expect(page.locator(".sheet")).toHaveCount(0);
    await expect(page.locator("div.lb[role='dialog']")).toBeVisible();
    expect(await openModals(page)).toEqual(["lb"]);
  }

  test("a media tile inside the sheet REPLACES it with the lightbox — the image reader", async ({ page }) => {
    // `si1`'s whole-object note: prose plus a markdown image, so `splitNoteMedia` leaves text behind
    // (which is what makes the ⤢ appear at all) and lifts the picture into a `NoteMedia` tile. The
    // remote image is blocked by `goOffline` and that is fine — the tile is a `<button>` that renders
    // and stays clickable either way, so the affordance is what is under test, not Yale's uptime.
    await openSheetOnAMediaNote(page, "sampler", "carries a picture");
    expect(await openModals(page)).toEqual(["sheet"]);
    await assertLightboxReplacesSheet(page);
  });
});
