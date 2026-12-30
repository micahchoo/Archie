// "Show items" in an exhibit and in All items: the items without notes, without a licence, and the hidden ones.
import { expect, test, type Page } from "@playwright/test";

const show = (page: Page) => page.getByRole("combobox", { name: "Show items" });
const offered = (page: Page) => show(page).locator("option");
const tiles = (page: Page) => page.locator(".tile .t");
const BY = "http://creativecommons.org/licenses/by/4.0/";

/** Two boxes. The first has a license itself, and one item in it too. One item of the second is hidden, and one has a note. */
async function boxes(page: Page): Promise<void> {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await page.goto("/studio/");
  await expect(page.locator(".safety-state")).toHaveText("Only in this browser, not in a file"); // the app's own first save is over
  await page.evaluate(async (BY) => {
    const store = await import("/studio/src/store.ts" as string);
    const meta = await store.loadLibraryMeta();
    const item = (id: string, label: string, more = {}) => ({ id, source: "https://fixture.test/none.jpg", label, width: 40, height: 30, ...more });
    await store.saveLibraryMeta({ ...meta, exhibits: [...meta.exhibits,
      { id: "b1", slug: "box-1", title: "Box 1", rights: BY, objects: [item("b1-1", "Mill"), item("b1-2", "Mill race", { rights: BY }), item("b1-3", "Quay")] },
      { id: "b2", slug: "box-2", title: "Box 2", objects: [item("b2-1", "Mill wheel"), item("b2-2", "Letter", { hidden: true })] },
    ] });
  }, BY);
  await page.reload();
}

test("All items shows those without a licence as a visitor sees them, also with a search and with Select", async ({ page }) => {
  await boxes(page);
  await page.getByRole("button", { name: /^All items/ }).click();
  await expect(offered(page)).toHaveText(["All items", "No notes (5)", "No licence (3)", "Hidden (1)"]);

  await show(page).selectOption({ label: "No licence (3)" });
  await expect(tiles(page)).toHaveText(["Mill", "Quay", "Mill wheel"]); // two of a box that has a license itself
  await expect(page.getByText("Visitors see no licence on these items, also when their exhibit has one. 1 hidden item without a licence is not here.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Examples/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  const search = page.getByRole("searchbox", { name: "Search exhibits, items and notes" });
  await search.fill("mill");
  await expect(tiles(page)).toHaveText(["Mill", "Mill wheel"]);
  await page.getByRole("button", { name: "Select all (2)" }).click();
  await show(page).selectOption({ label: "All items" });
  await expect(tiles(page)).toHaveText(["Mill", "Mill race", "Mill wheel"]);
  await expect(page.locator(".tile.selected .t")).toHaveText(["Mill", "Mill wheel"]);
  await search.fill("");
  await show(page).selectOption({ label: "Hidden (1)" });
  await expect(tiles(page)).toHaveText(["Letter"]);
  await expect(page.getByText("2 selected, 2 not shown")).toBeVisible();
});

test("the filter stays while an item is open, and the count follows; the exhibit has the same words", async ({ page }) => {
  await boxes(page);
  await page.getByRole("button", { name: /^All items/ }).click();
  await show(page).selectOption({ label: "No licence (3)" });
  await page.locator(".tile", { hasText: "Mill wheel" }).click();
  await page.getByRole("link", { name: /^Items/ }).click();
  await expect(offered(page)).toHaveText(["All items", "No notes (2)", "No licence (1)", "Hidden (1)", "Picture does not load (2)"]);
  await show(page).selectOption({ label: "No licence (1)" });
  await expect(page.getByText(/^Visitors see no licence on these items/)).toBeVisible();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: "Select all (1)" }).click();
  await page.getByRole("button", { name: "More for the selected items" }).click();
  await page.getByRole("menuitem", { name: "Rights…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rights — 1 item" });
  await dialog.getByRole("combobox", { name: "Licence" }).selectOption(BY);
  await dialog.getByRole("button", { name: "Apply to 1 item" }).click();
  await expect(page.getByText("Every item that visitors see has a licence.")).toBeVisible();
  await expect(page.getByText("1 selected, 1 not shown")).toBeVisible();
  await page.getByRole("button", { name: "Exhibits", exact: true }).first().click();
  await expect(tiles(page)).toHaveText(["Mill", "Quay"]);
  await expect(show(page).locator("option:checked")).toHaveText("No licence (2)");
});

test("All items knows which items have a note", async ({ page }) => {
  await boxes(page);
  await page.goto("/studio/#/voynich-reading/about");
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page.getByText(/^This is a template/)).toHaveCount(0);
  await page.getByRole("button", { name: "Exhibits", exact: true }).first().click();
  await page.getByRole("button", { name: /^All items/ }).click();
  const all = await tiles(page).count();
  await expect(offered(page).nth(1)).toHaveText(/^No notes \(\d+\)$/);
  await show(page).selectOption("notes");
  await expect(tiles(page).filter({ hasText: "Quay" })).toHaveCount(1);
  const left = await tiles(page).count();
  expect(left).toBeGreaterThanOrEqual(5);
  expect(left).toBeLessThan(all);
  await expect(show(page).locator("option:checked")).toHaveText(`No notes (${left})`);
});

test("Rights of exhibits says that items keep their own, and gives it to those that have none; one Undo takes all back", async ({ page }) => {
  await boxes(page);
  const stored = () => page.evaluate(async () => (await (await import("/studio/src/store.ts" as string)).loadLibraryMeta()).exhibits.filter((e: any) => /^box/.test(e.slug))
    .map((e: any) => [e.rights ?? "", ...e.objects.map((o: any) => `${o.rights ?? ""}${o.requiredStatement?.value ?? ""}`)].map((s) => s.replace(/http.*by\/4.0\//, "BY ").replace(/http.*by-sa\/4.0\//, "SA ").trim())));
  const before = [["BY", "", "BY", ""], ["", "", ""]];
  await expect.poll(stored).toEqual(before);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: "Select all (2)" }).click();
  await page.getByRole("button", { name: "Rights…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rights — 2 exhibits" });
  await expect(dialog.getByText(/^Items keep their own, and visitors do not see the licence or credit of an exhibit on its items\.\s+Of the 5 items here, 4 have no licence and 5 have no credit\.$/)).toBeVisible();
  await dialog.getByRole("combobox", { name: "Licence" }).selectOption({ label: "CC BY-SA 4.0" });
  await expect(dialog.getByRole("button", { name: "Apply to 2 exhibits", exact: true })).toBeEnabled();
  await dialog.getByRole("checkbox", { name: "Also give it to the items that have none of their own" }).check();
  await dialog.getByRole("button", { name: "Apply to 2 exhibits and 4 items" }).click();
  await expect(page.getByText("Changed the licence of 2 exhibits, and of 4 of their items that had none.")).toBeVisible();
  await expect.poll(stored).toEqual([["SA", "SA", "BY", "SA"], ["SA", "SA", "SA"]]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(stored).toEqual(before);
});

test("Rights of items of several exhibits, from All items without a licence", async ({ page }) => {
  await boxes(page);
  await page.getByRole("button", { name: /^All items/ }).click();
  await show(page).selectOption({ label: "No licence (3)" });
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: "Select all (3)" }).click();
  await page.getByRole("button", { name: "Rights…" }).click();
  const dialog = page.getByRole("dialog", { name: "Rights — 3 items" });
  await expect(dialog.getByText(/^Items keep their own/)).toHaveCount(0);
  await dialog.getByRole("combobox", { name: "Licence" }).selectOption(BY);
  await dialog.getByRole("button", { name: "Apply to 3 items" }).click();
  await expect(page.getByText("Changed the licence of 3 items.")).toBeVisible();
  await expect(page.getByText(/^Every item that visitors see has a licence/)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(tiles(page)).toHaveText(["Mill", "Quay", "Mill wheel"]);
});
