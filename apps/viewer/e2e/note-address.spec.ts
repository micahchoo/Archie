import { test, expect } from "@playwright/test";
import { goOffline, screenshotNotes } from "./offline.js";

// V100 / Archie-67b6 — the cite ladder's NOTE rung.
//
// It had never resolved, once. `route.ts` parses `#/<slug>/a/<id>` into ONE path segment; a published
// annotation id is the full IRI `{base}{slug}/annotations/{ULID}/v{n}`; the note resolver compared the
// two with `===`. Nothing could satisfy it, and both halves were individually correct — the defect
// lived only in the seam, which is why it survived a green unit suite (whose fixture used the same
// string on both sides) and five hand-driven spellings in the audit.
//
// SO THIS DRIVES A REAL PUBLISHED ID, taken from the committed manifest at runtime rather than
// hard-coded. A literal would rot silently the next time the tree is regenerated, and would then
// assert the degrade path while looking like it asserts the happy one.
//
// `screenshots` deliberately: it is the only seed exhibit whose images are LOCAL, so this runs in the
// hermetic offline suite. Its notes also live only on READING pages, which makes the test stronger —
// arrival must flip the reading on, not merely find the object.

/** The LAST note, so a resolver that falls back to the first one fails. */
const citedNote = async (baseURL: string) =>
  (await screenshotNotes(baseURL)).filter((n) => n.text.length > 12).at(-1)!;

test.describe("a cited note resolves from its address (V100)", () => {
  test("#/<slug>/a/<ULID> opens that exact note", async ({ page, baseURL }) => {
    const note = await citedNote(baseURL!);
    await goOffline(page);
    await page.goto(`./#/screenshots/a/${note.ulid}`);

    // The note card carries the cited note's OWN body — not merely "a note is open". Asserting that
    // some card appeared would pass against a resolver that landed on the first note of the exhibit,
    // which is exactly the plausible-looking wrong answer this bug produced.
    await expect(page.locator(".note-pop")).toContainText(note.text.slice(0, 40), { timeout: 20000 });
  });

  test("the address survives a reload — the same note is still open", async ({ page, baseURL }) => {
    const note = await citedNote(baseURL!);
    await goOffline(page);
    await page.goto(`./#/screenshots/a/${note.ulid}`);
    await expect(page.locator(".note-pop")).toContainText(note.text.slice(0, 40), { timeout: 20000 });
    await page.reload();
    await expect(page.locator(".note-pop")).toContainText(note.text.slice(0, 40), { timeout: 20000 });
  });

  test("an unknown note id degrades honestly instead of throwing (ADR-0003)", async ({ page }) => {
    // Notes are append-only/tombstoned, so citations outlive their targets. A dead cite must land the
    // reader on the exhibit with a word about it — never a blank page or an uncaught error.
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await goOffline(page);
    await page.goto("./#/screenshots/a/01ZZZZZZZZZZZZZZZZZZZZZZZZ"); // well-formed ULID, no such note
    // The notice first: it fades after 8 s.
    await expect(page.locator("button.arrival")).toContainText(/note isn’t in this exhibit/i);
    await expect(page.locator(".sections li")).toHaveCount(21);
    await expect(page.locator("h1, h2").first()).toBeVisible({ timeout: 20000 });
    expect(errors, `uncaught: ${errors.join(" | ")}`).toHaveLength(0);
  });

  test("a malformed note id degrades too", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await goOffline(page);
    await page.goto("./#/screenshots/a/not-a-real-id");
    await expect(page.locator("button.arrival")).toContainText(/note isn’t in this exhibit/i);
    await expect(page.locator(".sections li")).toHaveCount(21);
    await expect(page.locator("h1, h2").first()).toBeVisible({ timeout: 20000 });
    expect(errors, `uncaught: ${errors.join(" | ")}`).toHaveLength(0);
  });
});
