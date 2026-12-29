// Studio's pages for somebody who hears them and has no mouse: no line here moves or clicks one.
import { expect, test, type Page } from "@playwright/test";

test.setTimeout(60_000);
/** What has the keyboard, as a screen reader is given it. */
const heard = (page: Page) => page.evaluate(() => {
  const el = document.activeElement!, by = el.getAttribute("aria-describedby");
  return `${el.tagName} ${el.getAttribute("aria-label") ?? el.textContent!.trim()}${by ? `, ${document.getElementById(by)?.textContent}` : ""}`;
});
const press = async (page: Page, of: ReturnType<Page["locator"]>, key = "Enter") => { await of.focus(); await page.keyboard.press(key); };
const tab = (page: Page, name: string) => page.getByRole("navigation", { name: "Pages of this exhibit" }).getByRole("link", { name: new RegExp(`^${name}`) });

test("each page has its name in the tab, and the keyboard starts at its heading", async ({ page }) => {
  await page.goto("/studio/");
  await expect(page).toHaveTitle("Archie Library — Archie Studio");
  await press(page, page.locator(".card").filter({ hasText: "Reading the Unreadable" }));
  await expect.poll(() => heard(page)).toBe("H1 Reading the Unreadable, Items");
  await expect(page).toHaveTitle("Reading the Unreadable — Archie Studio");
  for (const name of ["Notes", "Narrative", "About"]) {
    await press(page, tab(page, name));
    await expect.poll(() => heard(page)).toBe(`H1 Reading the Unreadable, ${name}`);
    await expect(page).toHaveTitle(`${name} — Reading the Unreadable — Archie Studio`);
  }
  await press(page, tab(page, "Items"));
  const plate = page.locator("main [data-plate-id]").first(), item = (await plate.getAttribute("title"))!;
  await press(page, plate);
  await expect.poll(() => heard(page)).toBe(`H1 Reading the Unreadable, ${item}`);
  await expect(page).toHaveTitle(`${item} — Reading the Unreadable — Archie Studio`);
  await page.keyboard.press("Tab");
  expect(await heard(page)).toMatch(/^A Items/); // the first control after the name

  await press(page, page.getByRole("button", { name: "Exhibits" }).first());
  await expect.poll(() => heard(page)).toMatch(/^BUTTON Reading the Unreadable/); // the way back leads to the card
  await expect(page).toHaveTitle("Archie Library — Archie Studio");
});

test("a new exhibit starts at its heading, and a note that opens keeps the keyboard", async ({ page }) => {
  await page.goto("/studio/");
  await press(page, page.getByRole("button", { name: "New exhibit" }));
  await press(page, page.getByRole("button", { name: /^Start empty/ }));
  await page.getByRole("textbox", { name: "Exhibit title" }).focus();
  await page.keyboard.type("Letters");
  await press(page, page.getByRole("button", { name: "Create exhibit" }));
  await expect.poll(() => heard(page)).toBe("H1 Letters, Items");

  await page.evaluate(() => { location.hash = "#/voynich-reading/notes"; });
  const row = page.locator(".page [data-note-id]").first();
  await expect(row).toBeVisible();
  await press(page, row);
  await expect(page.locator(".item-name")).toBeVisible();
  await page.waitForTimeout(500);
  expect(await heard(page)).not.toMatch(/^BODY/);
});

test("Next item keeps the keyboard at the last item", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading");
  const last = page.locator("main [data-plate-id]").last();
  await press(page, last);
  await press(page, page.getByRole("button", { name: "Previous item" }));
  await press(page, page.getByRole("button", { name: "Next item" }));
  await expect(page.getByRole("button", { name: "Next item" })).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("button", { name: "Next item" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".stepper .at")).toHaveText(/^Item (\d+) of \1$/);
});

for (const view of ["grid", "list"]) test(`in Select mode Tab stops at each item, in the ${view}`, async ({ page }) => {
  await page.goto("/studio/#/voynich-reading");
  await page.getByRole("combobox", { name: "View items as" }).selectOption({ label: view === "grid" ? "Comfortable" : "List" });
  await press(page, page.getByRole("button", { name: "Select", exact: true }));
  const plates = page.locator("main [data-plate-id]"), names = await plates.evaluateAll((all) => all.map((p) => (p as HTMLElement).title));
  await plates.first().focus();
  const stops: string[] = [];
  for (let i = 0; i < names.length * 3; i++) {
    const at = await page.evaluate(() => (document.activeElement as HTMLElement).matches("[data-plate-id]") ? (document.activeElement as HTMLElement).title : "");
    if (at) stops.push(at);
    await page.keyboard.press("Tab");
  }
  expect(stops).toEqual(names);
  // Space chooses, and the arrows still go from item to item.
  await plates.nth(1).focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("Shift+ArrowRight");
  await expect(plates.nth(2)).toBeFocused();
  for (const [n, on] of [[0, "false"], [1, "true"], [2, "true"], [3, "false"]] as const) await expect(plates.nth(n)).toHaveAttribute("aria-pressed", on);
});

test("with forced colours what is chosen does not look like what is not", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto("/studio/");
  /** What is drawn of an element: its lower line, and its ground. */
  const look = (of: ReturnType<Page["locator"]>) => of.evaluate((n) => { const s = getComputedStyle(n); return `${s.borderBottomColor} ${s.backgroundColor}`; });
  const lens = (name: RegExp) => page.locator("main").getByRole("button", { name });
  await expect(lens(/^Exhibits/)).toBeVisible();
  expect(await look(lens(/^Exhibits/))).not.toBe(await look(lens(/^All items/)));
  await page.goto("/studio/#/voynich-reading");
  await expect(tab(page, "Items")).toBeVisible();
  expect(await look(tab(page, "Items"))).not.toBe(await look(tab(page, "Notes")));
  expect(await look(tab(page, "Narrative"))).toBe(await look(tab(page, "Notes")));
  await press(page, page.getByRole("button", { name: "Select", exact: true }));
  await press(page, page.locator("main [data-plate-id]").first(), "Space");
  const boxes = page.locator("main .checkbox");
  expect(await look(boxes.first())).not.toBe(await look(boxes.nth(1)));
});

test("on the way from an item to another exhibit the tab does not name an item that is not opened", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading");
  const plates = page.locator("main [data-plate-id]"), last = (await plates.last().getAttribute("data-plate-id"))!, name = (await plates.last().getAttribute("title"))!;
  await page.goto("/studio/#/language-atlas");
  await press(page, plates.first());
  await expect(page.locator(".item-name")).toBeVisible();
  const said = await page.evaluateHandle(() => {
    const all: string[] = [];
    new MutationObserver(() => all.push(document.title)).observe(document.head, { subtree: true, childList: true, characterData: true });
    return all;
  });
  await page.evaluate((to) => { location.hash = to; }, `#/voynich-reading/o/${last}`);
  await expect(page).toHaveTitle(`${name} — Reading the Unreadable — Archie Studio`);
  expect(new Set(await said.jsonValue())).toEqual(new Set(["Reading the Unreadable — Archie Studio", `${name} — Reading the Unreadable — Archie Studio`]));
});
