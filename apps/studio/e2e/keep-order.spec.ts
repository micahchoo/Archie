import { expect, test, type Page } from "@playwright/test";

// An order that the author can see is also one that the author can keep, for the items of an exhibit and for the exhibits
// of the library. The library is as large as one of an archive: 400 items in one exhibit, 1,200 in all.
const DATES = ["May 1923", "", "1923-05-04", "c. 1923", "1920s", "undated", "[192-?]", "1919"];
test.setTimeout(90_000); // the walks are long, and each step waits for hundreds of pictures on a slow computer
const PIXEL = "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==";

/** Its own exhibits, "Exhibit 40" down to "Exhibit 1"; the first in the library has 400 items. */
async function archive(page: Page, exhibits = 40) {
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await page.evaluate(async ({ exhibits, DATES, PIXEL }) => {
    const store = await import("/studio/src/store.ts" as string);
    const meta = await store.loadLibraryMeta();
    const items = (n: number, e: number) => Array.from({ length: n }, (_, i) => ({
      id: `e${e}i${i}`, source: PIXEL, label: `scan ${i + 1}`, ...(DATES[i % DATES.length] ? { metadata: [{ property: "dcterms:date", value: DATES[i % DATES.length] }] } : {}),
    }));
    const own = Array.from({ length: exhibits }, (_, k) => exhibits - k).map((n, k) => ({ id: `ex-exhibit-${n}`, slug: `exhibit-${n}`, title: `Exhibit ${n}`, objects: items(k === 0 ? 400 : 20 + (n % 3), n) }));
    await store.saveLibraryMeta({ ...meta, title: "Archive", exhibits: [...meta.exhibits, ...own] });
  }, { exhibits, DATES, PIXEL });
  await page.reload();
  await expect(page.getByRole("combobox", { name: "Sort exhibits" })).toBeVisible();
}
/** Nothing while Studio writes the file: ask again. */
const stored = (page: Page, slug?: string) => page.evaluate(async (slug) => {
  const meta = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta().catch(() => null);
  if (!meta) return [];
  return slug ? meta.exhibits.find((e: any) => e.slug === slug).objects.map((o: any) => o.label) : meta.exhibits.filter((e: any) => e.id.startsWith("ex-exhibit")).map((e: any) => e.title);
}, slug);
const cards = (page: Page) => page.locator("main > ul .title");
const card = (page: Page, title: string) => page.locator("main > ul button.card").filter({ has: page.getByText(title, { exact: true }) });
const sortExhibits = (page: Page) => page.getByRole("combobox", { name: "Sort exhibits" });
const sortItems = (page: Page) => page.getByRole("combobox", { name: "Sort items" });
const keep = (page: Page) => page.getByRole("button", { name: "Keep this order" });
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });

test("400 items in the order of their dates: one press keeps it for visitors, and one takes it back", async ({ page }) => {
  await archive(page);
  await card(page, "Exhibit 40").click();
  const rows = page.locator("main [data-row] .name");
  await expect(rows).toHaveCount(400);
  const before = await stored(page, "exhibit-40");
  expect(before).toHaveLength(400);
  await expect(keep(page)).toHaveCount(0);
  await sortItems(page).selectOption({ label: "Date" });
  await expect(page.getByText("100 items without a clear date are last, in the order that they had.")).toBeVisible();
  const seen = await rows.allTextContents();
  expect(seen.slice(0, 2)).toEqual(["scan 8", "scan 16"]); // 1919
  await keep(page).click();
  await expect(page.getByText("Visitors now get the items in the order of their dates. 100 items without a clear date are last, in the order that they had.")).toBeVisible();
  await expect(sortItems(page)).toHaveValue("reading");
  await expect(sortItems(page)).toBeFocused();
  expect(await rows.allTextContents()).toEqual(seen);
  await expect.poll(() => stored(page, "exhibit-40")).toEqual(seen);
  await undo(page).click();
  await expect.poll(() => stored(page, "exhibit-40")).toEqual(before);
  await expect(undo(page)).toHaveCount(0);
});

test("a position can be given while a sort is on: the reading order comes, with what was selected", async ({ page }) => {
  await archive(page, 2);
  await card(page, "Exhibit 2").click();
  await sortItems(page).selectOption({ label: "Name" });
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator("main [data-row]").nth(2).getByRole("button").first().click();
  await page.getByRole("button", { name: "Move to position…" }).click();
  await expect(sortItems(page)).toHaveValue("reading");
  await expect(page.getByText("1 selected", { exact: true })).toBeVisible();
  const field = page.getByRole("spinbutton", { name: /^Move to position/ });
  await expect(field).toBeFocused();
  await field.fill("1");
  await field.press("Enter");
  await expect.poll(async () => (await stored(page, "exhibit-2"))[0]).toBe("scan 3");
});

test("the exhibits: a position, a drag and a sort each set the order that visitors get, with Undo", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await archive(page);
  const start = await stored(page);
  expect(start.slice(0, 3)).toEqual(["Exhibit 40", "Exhibit 39", "Exhibit 38"]);

  // The page begins with what changed last. The way to the order of visitors is on it.
  await page.getByRole("button", { name: "Show the library order" }).click();
  await expect(sortExhibits(page)).toHaveValue("library");

  await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const title of ["Exhibit 7", "Exhibit 5"]) await card(page, title).click();
  const field = page.getByRole("spinbutton", { name: /^Move to position/ });
  await field.fill("1");
  await field.press("Enter");
  await expect(page.getByText("2 exhibits moved to position 1.")).toBeVisible();
  await expect(cards(page).nth(1)).toHaveText("Exhibit 5"); // also while Select is on
  await expect.poll(async () => (await stored(page)).slice(0, 3)).toEqual(["Exhibit 7", "Exhibit 5", "Exhibit 40"]);
  await undo(page).click();
  await expect.poll(() => stored(page)).toEqual(start);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.evaluate(() => scrollTo(0, 0));
  const from = (await card(page, "Exhibit 38").boundingBox())!, to = (await card(page, "Exhibit 40").boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(to.x + 60, to.y + 40, { steps: 6 });
  await expect(page.getByText("Position 1", { exact: true })).toBeVisible();
  await page.mouse.move(to.x + 20, to.y + 40, { steps: 3 });
  await page.mouse.up();
  await expect(page.getByText("“Exhibit 38” moved to position 1.")).toBeVisible();
  await expect(cards(page).first()).toHaveText("Exhibit 38");
  await undo(page).click();
  await expect.poll(() => stored(page)).toEqual(start);

  await sortExhibits(page).selectOption({ label: "Name" });
  await keep(page).click();
  await expect(page.getByText("Visitors now get the exhibits in the order of their names.")).toBeVisible();
  await expect(sortExhibits(page)).toHaveValue("library");
  await expect(sortExhibits(page)).toBeFocused();
  const byName = Array.from({ length: 40 }, (_, i) => `Exhibit ${i + 1}`);
  await expect(cards(page)).toHaveText(byName);
  await expect.poll(() => stored(page)).toEqual(byName);
  await page.reload();
  await expect(cards(page)).toHaveText(byName);

  // A search shows only a part, so nothing moves.
  await sortExhibits(page).selectOption({ label: "Number of items" });
  await page.getByRole("searchbox").fill("Exhibit 1");
  await expect(keep(page)).toBeDisabled();
});

test("what was selected in a search moves when the search is gone, and a search during a drag moves nothing", async ({ page }) => {
  await archive(page, 12);
  await sortExhibits(page).selectOption({ label: "Library order" });
  const start = await stored(page), search = page.getByRole("searchbox");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await search.fill("Exhibit 3");
  await expect(cards(page).first()).toHaveText("Exhibit 3"); // the best result is first, and visitors get it as the tenth
  await card(page, "Exhibit 3").click();
  const field = page.getByRole("spinbutton", { name: /^Move to position/ });
  await expect(field).toBeDisabled();
  await search.fill("");
  await expect(cards(page)).toHaveCount(12);
  await field.fill("2");
  await field.press("Enter");
  const moved = ["Exhibit 12", "Exhibit 3", ...start.filter((t: string) => t !== "Exhibit 12" && t !== "Exhibit 3")];
  await expect.poll(() => stored(page)).toEqual(moved);
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await page.evaluate(() => scrollTo(0, 0));
  await search.focus();
  const from = (await card(page, "Exhibit 11").boundingBox())!, to = (await card(page, "Exhibit 12").boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + 40);
  await page.mouse.down();
  await page.mouse.move(to.x + 20, to.y + 40, { steps: 6 });
  await expect(page.getByText("Position 1", { exact: true })).toBeVisible();
  await search.fill("Exhibit 9");
  await expect(cards(page).first()).toHaveText("Exhibit 9");
  await page.mouse.up();
  await search.fill("");
  await expect(cards(page)).toHaveText(moved);
  expect(await stored(page)).toEqual(moved);
});

test("a double click on what changes the order does not reach what lies there then", async ({ page }) => {
  await archive(page, 12);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  const twice = async (name: string) => {
    const box = (await page.getByRole("button", { name }).boundingBox())!, at = [box.x + box.width / 2, box.y + box.height / 2] as const;
    await page.mouse.click(...at);
    await page.waitForTimeout(150);
    await page.mouse.click(...at);
    await page.waitForTimeout(600);
  };
  await twice("Show the library order");
  await expect(sortExhibits(page)).toHaveValue("library");
  await expect(sortExhibits(page)).toBeFocused();
  await expect(cards(page)).toHaveCount(12); // no exhibit was opened
  await sortExhibits(page).selectOption({ label: "Name" });
  await twice("Keep this order");
  await expect(sortExhibits(page)).toBeFocused();
});

test("Ctrl+Z takes back a kept order, of the exhibits and of the items, and says it once", async ({ page }) => {
  await archive(page, 6);
  const said = (words: string) => page.locator('[role="status"], [role="alert"], [aria-live]:not([aria-live="off"])').filter({ hasText: words }).filter({ hasNot: page.getByRole("status") });
  const exhibits = await stored(page);
  await sortExhibits(page).selectOption({ label: "Name" });
  await keep(page).click();
  await expect.poll(() => stored(page)).toEqual([...exhibits].reverse());
  await page.keyboard.press("Control+z");
  await expect.poll(() => stored(page)).toEqual(exhibits);
  await expect(said("Visitors now get the exhibits in the order of their names.")).toHaveCount(1);
  await expect(undo(page)).toHaveCount(0);

  await card(page, "Exhibit 2").click();
  const items = await stored(page, "exhibit-2");
  await sortItems(page).selectOption({ label: "Date" });
  await keep(page).click();
  await expect.poll(() => stored(page, "exhibit-2")).not.toEqual(items);
  await expect(undo(page)).toHaveCount(1); // one line, about the last act
  await page.keyboard.press("Control+z");
  await expect.poll(() => stored(page, "exhibit-2")).toEqual(items);
  await expect(said("Visitors now get the items in the order of their dates.")).toHaveCount(1);
  await page.keyboard.press("Control+z"); // no act of this exhibit is left, and that of the library is not here
  await page.waitForTimeout(600);
  expect(await stored(page)).toEqual(exhibits);
});

test("Keep this order takes room in the bar, and New exhibit does not fall to a row of its own", async ({ page }) => {
  await archive(page, 3);
  await sortExhibits(page).selectOption({ label: "Name" });
  const top = async (name: string, role: "button" | "searchbox") => (await page.getByRole(role, { name }).boundingBox())!.y;
  for (const width of [1280, 1217, 1180, 1100, 1041, 834, 700, 390]) {
    await page.setViewportSize({ width, height: 720 });
    await expect(page.getByRole("button", { name: "More", exact: true })).toHaveCount(width <= 600 ? 1 : 0);
    await expect(keep(page)).toBeInViewport({ ratio: 1 });
    await expect.poll(async () => Math.abs((await top("New exhibit", "button")) - (await top("Search exhibits, items and notes", "searchbox"))), { message: `at ${width} px` }).toBeLessThan(12);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `at ${width} px`).toBeLessThanOrEqual(0);
  }
});

test("visitors get the exhibits in the kept order", async ({ page }) => {
  await archive(page, 3);
  await sortExhibits(page).selectOption({ label: "Name" });
  await keep(page).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  const titles = page.locator("a.card");
  await expect(titles).toHaveCount(3);
  for (const n of [1, 2, 3]) await expect(titles.nth(n - 1)).toContainText(`Exhibit ${n}`);
});

test("the part that moves exhibits loads only when it is needed, and the page says so when it does not", async ({ page }) => {
  let asked = 0;
  await page.route("**/src/exhibit-order.svelte.ts*", (route) => { asked++; return route.abort(); });
  await archive(page, 3);
  await sortExhibits(page).selectOption({ label: "Name" });
  await expect(cards(page).first()).toHaveText("Exhibit 1");
  expect(asked).toBe(0);
  await keep(page).click(); // needs nothing that is not here
  await expect.poll(() => stored(page)).toEqual(["Exhibit 1", "Exhibit 2", "Exhibit 3"]);
  await expect(page.getByRole("alert").filter({ hasText: "Part of Archie didn't load. Reload to continue." })).toBeVisible();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await card(page, "Exhibit 2").click();
  await expect(page.getByRole("button", { name: /^Delete 1/ })).toBeVisible(); // the rest of Select works
  await page.unrouteAll();
  await page.getByRole("button", { name: "Reload" }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await card(page, "Exhibit 2").click();
  await expect(page.getByRole("spinbutton", { name: /^Move to position/ })).toBeEnabled();
});
