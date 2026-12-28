import { test, expect, type Page } from "@playwright/test";

// Archie-3b9f — "Set as reading order": turn the active sort INTO the exhibit's canonical order.
//
// Why this needs a driven browser and not svelte-check: the control is behind `{#if sortMode !== …}`
// and its handler writes through `onreorder`, and BOTH of those are invisible to every static gate.
// `[[two-typescript-compilers]]` is the file on this exact class — a prop typed but not destructured
// rendered a dead Cancel button at 0 errors / 0 warnings. The claim here is "clicking it reorders the
// exhibit", and only a real click can make that claim.
//
// The plate NUMBER is the assertion surface: it renders the CANONICAL reading-order position (the
// component's `orderIndexOf`), deliberately unchanged by sorting. So "number 1 is now the
// alphabetically-first plate" is exactly the property under test, and it cannot be satisfied by the
// sort alone — a sorted view leaves the numbers scrambled, which is the pre-fix state.

const commit = (page: Page) => page.getByRole("button", { name: "Set as reading order" });
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const sort = (page: Page) => page.getByLabel("Sort media items");

async function openFirstExhibit(page: Page): Promise<void> {
  await page.goto("/studio/");
  // Anchor shape borrowed from navigation.spec.ts (`button.card`). Two lessons are baked in here:
  //
  // 1. The first version GUESSED the selector (`[data-testid=library-card], .library-card, article`)
  //    and all four tests timed out at 30s against perfectly good code — a broken locator is
  //    indistinguishable from a broken feature, the false-red half of [[a-green-run-is-one-sample]].
  // 2. Then it hard-coded "The Rosettes", the exhibit navigation.spec uses — which has exactly ONE
  //    object. Both ordering tests skipped themselves, the run reported "2 passed", and the feature
  //    was untested. [[playwright-count-does-not-wait]]: watch the SKIPPED count, a conditional skip
  //    that can be reached by accident is worse than a missing test.
  //
  // So: pick by the property the test actually needs — an exhibit with 2+ objects — rather than by
  // name. If NO exhibit qualifies that is a fixture failure and must be loud, not a silent skip.
  const cards = page.locator("button.card");
  await expect(cards.first()).toBeVisible(); // count() does not wait for the start
  const n = await cards.count();
  for (let i = 0; i < n; i++) {
    await cards.nth(i).click();
    await expect(sort(page)).toBeVisible();
    if ((await page.locator("button.plate[data-plate-id]").count()) >= 2) return;
    await page.goBack();
    await expect(cards.first()).toBeVisible();
  }
  throw new Error(`no seeded exhibit has 2+ objects (checked ${n} cards) — this suite cannot test ordering`);
}

/** The visible plate labels, in the order the overview is showing them. The plate button carries its
 *  label as `title` (there is no separate label node in grid mode), so read the attribute. */
async function visibleLabels(page: Page): Promise<string[]> {
  const titles = await page.locator("button.plate[data-plate-id]").evaluateAll(
    (els) => els.map((e) => (e as HTMLElement).title.trim()),
  );
  return titles.filter((t) => t.length > 0);
}

test.describe("Set the active sort as the reading order (Archie-3b9f)", () => {
  test("a sort can become the reading order, a search blocks it, and undo puts the old order back", async ({ page }) => {
    await openFirstExhibit(page);
    const first = await visibleLabels(page);
    expect(first.length).toBeGreaterThanOrEqual(2);
    // The pages of the example are in the order of their names (f1r before f18v), so another order comes first.
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.locator("button.plate[data-plate-id]").first().click();
    await page.getByRole("spinbutton", { name: "Move to place" }).fill("3");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await expect.poll(() => visibleLabels(page)).not.toEqual(first);
    const before = await visibleLabels(page);
    await expect(commit(page)).toHaveCount(0); // committing reading order onto itself is a no-op
    await sort(page).selectOption("name");
    await expect(commit(page)).toBeEnabled();

    // A filtered view is a subset, so committing it would have to invent a rule for the objects you cannot
    // see. Disabled with a reason, not hidden, so "why can't I?" has an answer where it is asked.
    const search = page.getByLabel("Search media titles");
    await search.fill("a");
    await expect(commit(page)).toBeDisabled();
    await expect(commit(page)).toHaveAttribute("title", /Clear the search first/);
    await search.fill("");
    await expect(commit(page)).toBeEnabled();
    await expect(page.locator("button.plate[data-plate-id]")).toHaveCount(before.length);

    const sorted = await visibleLabels(page);
    expect(sorted, "the fixture is already in name order, so a commit would prove nothing").not.toEqual(before);

    await commit(page).click();
    await expect(undo(page)).toBeVisible();
    // The view is reading order again: it must not still claim "sorted by name" once that IS the order.
    await expect(sort(page)).toHaveValue("reading");
    // Against the SORTED list, so an undo of a commit that never happened cannot pass.
    expect(await visibleLabels(page)).toEqual(sorted);
    await undo(page).click();
    expect(await visibleLabels(page)).toEqual(before);
  });
});
