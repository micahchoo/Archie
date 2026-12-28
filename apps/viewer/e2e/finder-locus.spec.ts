import { test, expect, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";

// V106 / Archie-9eeb — the finder said WHAT it found and never WHERE it was.
//
// This spec exists because the capability was twice recorded as delivered without this surface ever
// being touched. `Archie-3ea1` and `Archie-99b1` both closed V106's substrate honestly — the address
// grammar parses and writes every rung — and `SearchOverlay.svelte` went on rendering a bare body and
// some tags. So the assertions below are deliberately about the RENDERED DOM of the running app, not
// about `locateNotes`. `search-index.test.ts` proves the projection; only a driven browser proves a
// reader can see it. (.claude/rules/two-typescript-compilers.md: a gate proves the code COMPILED,
// never that the output CARRIES anything.)
//
// `screenshots` deliberately, for three reasons at once: its images are LOCAL so this runs hermetic;
// it is a NARRATIVE, so it exercises the section rung as well as the object rung; and every one of
// its 21 sections activates a DISTINCT canvas, so `locateNotes`'s sole-occupant rule fires for every
// note. Its notes also live only on READING pages, which makes the test stronger — a locus that
// stopped at the base annotation page would place none of them.
//
// Every expected string is read from the published manifest at runtime. A literal object label would
// rot the next time the tree is regenerated and would then assert nothing while looking green.

interface PlacedNote {
  ulid: string;
  text: string;
  /** The authored label of the canvas this note targets — what the locus line must say. */
  canvasLabel: string;
  /** The title of the section that activates that canvas — the narrative rung of the locus. */
  sectionTitle: string;
}

/** Every note in the published tree, paired with the place the finder is required to name. */
async function placedNotes(baseURL: string): Promise<{ notes: PlacedNote[]; total: number }> {
  const res = await fetch(new URL("published/screenshots/manifest.json", baseURL));
  const manifest = (await res.json()) as {
    items: Array<{ id: string; label?: Record<string, string[]>; annotations?: Array<{ items?: Array<Record<string, unknown>> }> }>;
    structures?: Array<{ label?: Record<string, string[]>; items?: Array<string | { id: string }> }>;
  };
  const first = (l?: Record<string, string[]>): string => (l ? (Object.values(l)[0]?.[0] ?? "") : "");

  // canvas id → section title. A canvas shown by two sections has no sole owner, so the app (correctly)
  // names no section for it: it gets no title here and its notes are skipped as probes.
  const sectionOfCanvas = new Map<string, string>();
  const seen = new Set<string>();
  for (const s of manifest.structures ?? []) {
    for (const it of s.items ?? []) {
      const canvasId = (typeof it === "string" ? it : it.id).split("#")[0]!;
      if (seen.has(canvasId)) sectionOfCanvas.delete(canvasId); // two sections ⇒ no sole owner
      else sectionOfCanvas.set(canvasId, first(s.label));
      seen.add(canvasId);
    }
  }

  const notes: PlacedNote[] = [];
  const ids = new Set<string>();
  for (const canvas of manifest.items) {
    const canvasLabel = first(canvas.label);
    const sectionTitle = sectionOfCanvas.get(canvas.id) ?? "";
    for (const page of canvas.annotations ?? []) {
      for (const raw of page.items ?? []) {
        ids.add(String(raw.id));
        const ulid = String(raw.id).split("/annotations/")[1]?.split("/")[0];
        const body = Array.isArray(raw.body) ? raw.body[0] : raw.body;
        const text = (body as { value?: string } | undefined)?.value ?? "";
        if (!ulid || !canvasLabel || !sectionTitle) continue;
        notes.push({ ulid, text, canvasLabel, sectionTitle });
      }
    }
  }
  if (notes.length === 0) throw new Error("no placed notes in the published screenshots manifest");
  return { notes, total: ids.size };
}

/**
 * Open the exhibit and its finder, the way a reader does — click the visible trigger.
 *
 * Waits on `.finder-input`, which the overlay itself renders, before returning. The overlay is behind
 * a lazy `import()` (`ExhibitView.svelte:31`, `SearchOverlayLazy`), so anything measured before it
 * hydrates measures an empty panel — and a count taken there reads 0 while looking like a finding
 * (.claude/rules/playwright-count-does-not-wait.md).
 */
async function openFinder(page: Page): Promise<void> {
  await page.goto("./#/screenshots");
  const trigger = page.locator("button.finder-trigger");
  await expect(trigger).toBeVisible({ timeout: 30_000 });
  await trigger.click();
  await expect(page.locator("input.finder-input")).toBeVisible({ timeout: 30_000 });
}

test.describe("a finder result says where it lives (V106)", () => {
  test("every hit names its object and section, and activating one lands on that note's own rung", async ({ page, baseURL }) => {
    const { notes, total } = await placedNotes(baseURL!);
    // A note with enough prose to address a single row by its own words.
    const probe = notes.find((n) => n.text.length > 24)!;
    await goOffline(page);
    await openFinder(page);

    // With no query the finder lists every note of the exhibit, across every reading, and each one says
    // where it is. The count comes from the published tree, so it moves with the fixture.
    for (const part of [".result", ".result-locus", ".locus-object", ".locus-section"]) {
      await expect(page.locator(`.finder-results ${part}`)).toHaveCount(total);
    }

    // The long list of results does not crush the tags: they keep their full share, a fifth of the window.
    const tags = (await page.locator(".finder-facets").boundingBox())!;
    expect(tags.height).toBeCloseTo(page.viewportSize()!.height / 5);

    const snippet = probe.text.replace(/\s+/g, " ").slice(0, 40);
    await page.locator("input.finder-input").fill(snippet);
    const row = page.locator(".finder-results li").filter({ hasText: snippet }).first();
    await expect(row).toBeVisible();
    // The exact authored names: an id here, or the object's name on both lines, fails.
    await expect(row.locator(".locus-object")).toHaveText(probe.canvasLabel);
    await expect(row.locator(".locus-section")).toHaveText(probe.sectionTitle);
    await row.locator("button.result").click();

    // The address is the artifact. `arriveAtNote` is the one route out of the finder, and it feeds
    // ExhibitView's single `locus` derivation (`:206`) — so the bar naming this note's rung is proof
    // the finder handed off a note and not merely an object. `#/screenshots` alone (the exhibit) or
    // `#/screenshots/o/<id>` (the object's top) are exactly the two wrong answers.
    await expect(page).toHaveURL(new RegExp(`#/screenshots/a/${probe.ulid}(\\?|$)`), { timeout: 30_000 });
    // And the note itself is open, not just addressed.
    await expect(page.locator(".open-note")).toContainText(probe.text.slice(0, 40), { timeout: 30_000 });
    // The reader chose this note here, so no notice says that a link brought them. One count, not a
    // waiting assertion: the notice fades by itself, and a wait would pass once it had gone.
    expect(await page.locator("button.arrival").count(), "a finder jump is not a followed link").toBe(0);
  });
});
