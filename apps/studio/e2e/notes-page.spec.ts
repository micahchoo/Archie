// The page of all notes of an exhibit: to find one and come back, and to do the same to several.
import { expect, test, type Page } from "@playwright/test";
import { COPY, goTo, keepExample, storedNotes, tabs, toPage } from "./exhibit-pages.js";
import { openLocalArticle } from "./local-article.js";
import { readStored } from "./stored-text.js";

test.setTimeout(60_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester")); // or the first note asks for a name
});

const list = (page: Page) => page.getByRole("list", { name: "Notes of this exhibit" });
const rows = (page: Page) => list(page).getByRole("button");
const search = (page: Page) => page.getByRole("searchbox", { name: "Search notes and tags" });
const itemsShown = (page: Page) => rows(page).locator(".item").evaluateAll((all) => all.map((i) => i.textContent!)); // also what is off the screen
const tray = (page: Page) => page.getByRole("group", { name: "Selected notes" });
const tagField = (page: Page) => tray(page).getByRole("textbox", { name: "Add a tag to the selected notes" });
async function pick(page: Page, ...at: number[]): Promise<string[]> {
  if (!await tray(page).count()) await page.getByRole("button", { name: "Select", exact: true }).click();
  const ids: string[] = [];
  for (const i of at) { await rows(page).nth(i).click(); ids.push((await rows(page).nth(i).getAttribute("data-note-id"))!); }
  return ids;
}
async function toNotes(page: Page) {
  await page.evaluate(() => { location.hash = `#/${location.hash.split("/")[1]}/notes`; });
  await expect(rows(page).first()).toBeVisible();
}
const stored = async (page: Page, ids: readonly string[]) => (await storedNotes(page)).filter((n) => ids.includes(n.id));
/** One stored note. While Archie writes the file nothing is there for a moment: then it reads again. */
const oneStored = (page: Page, id: string) => readStored(async () => {
  const [note] = await stored(page, [id]);
  if (!note) throw new Error(`no stored note ${id}`);
  return note;
});

test("a word finds a note on any item, one press opens it there, and Back leads to its row", async ({ page }) => {
  await keepExample(page, "notes");
  const all = await rows(page).count();
  await expect(tabs(page).getByRole("link", { name: /^Notes/ })).toHaveText(`Notes ${all}`);
  await search(page).fill('"leaf opening"');
  await expect(rows(page)).toHaveCount(0);
  await search(page).fill("leaf opening"); // the words, in any order
  await expect(rows(page).filter({ hasText: /opening leaf/i })).toHaveCount(1);
  await search(page).fill('"opening leaf"'); // as it stands
  await expect(rows(page)).toHaveCount(1);
  const row = rows(page).first(), text = (await row.locator(".text").textContent())!, item = (await row.locator(".item").textContent())!;
  await row.click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/o/`));
  await expect(page.getByRole("textbox", { name: "Item name" })).toHaveValue(item);
  await expect(page.locator(".note-editor-region").getByRole("textbox").first()).toHaveValue(new RegExp(text.slice(0, 16)));
  await page.goBack();
  await expect(search(page)).toHaveValue('"opening leaf"');
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toBeFocused();

  // From far down the list too, and by Archie's own way back.
  await search(page).fill("");
  const far = rows(page).nth(all - 12);
  await far.scrollIntoViewIfNeeded();
  const top = await list(page).evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(500);
  await far.click();
  await page.getByRole("link", { name: /^Notes/ }).click();
  await expect(far).toBeFocused();
  await expect(far).toBeInViewport();
  expect(Math.abs(await list(page).evaluate((el) => el.scrollTop) - top)).toBeLessThan(3);
});

test("a word with a typing mistake finds what is close, and the list says so", async ({ page }) => {
  await keepExample(page, "notes");
  const close = page.getByRole("status").filter({ hasText: "These are close" });
  await search(page).fill("opening leaf");
  await expect(rows(page).first()).toBeVisible();
  await expect(close).toHaveCount(0);
  await search(page).fill("openign leaf");
  await expect(close).toHaveText("Nothing has “openign leaf”. These are close:");
  await expect(rows(page).filter({ hasText: /opening leaf/i })).toHaveCount(1);
  await search(page).fill('"openign leaf"');
  await expect(rows(page)).toHaveCount(0);
  await expect(close).toHaveCount(0);
});

test("a search offers a shorter word that finds more, and says how many", async ({ page }) => {
  await keepExample(page, "notes");
  const also = page.getByRole("button", { name: /^plant \(\d+\)$/ });
  await search(page).fill("plants");
  const many = Number(/\d+/.exec(await also.innerText())![0]);
  expect(many).toBeGreaterThan(await rows(page).count());
  await also.click();
  await expect(search(page)).toHaveValue("plant");
  await expect(rows(page)).toHaveCount(many);
});

test("a note that its item hides is shown when its row is pressed", async ({ page }) => {
  await keepExample(page, "notes");
  await page.getByRole("combobox", { name: "Show notes of" }).selectOption({ label: "Hoax reading" });
  const id = await rows(page).first().getAttribute("data-note-id");
  await rows(page).first().click();
  await page.getByRole("checkbox", { name: "Show the notes of Hoax reading" }).uncheck();
  await expect(page.locator(`.note-opt[data-note-id="${id}"]`)).toHaveCount(0);
  await page.goBack();
  await list(page).locator(`[data-note-id="${id}"]`).click();
  await expect(page.locator(`.note-opt[data-note-id="${id}"]`)).toHaveAttribute("aria-expanded", "true");
});

test("the list runs from the newest note or by item, and shows one reading or one item", async ({ page }) => {
  await keepExample(page, "notes");
  const newest = await rows(page).evaluateAll((all) => all.map((r) => (r as HTMLElement).dataset.noteId!));
  expect(newest).toEqual([...newest].sort().reverse());
  await page.getByRole("combobox", { name: "Sort notes" }).selectOption({ label: "In item order" });
  const runs = (await itemsShown(page)).filter((name, i, all) => name !== all[i - 1]);
  expect(new Set(runs).size).toBe(runs.length); // all notes of one item together
  await toPage(page, "Items");
  await expect(page.locator(".plate .name").first()).toBeVisible();
  const plates = await page.locator(".plate .name").evaluateAll((all) => all.map((p) => p.textContent!.trim()));
  await toPage(page, "Notes");
  expect(runs).toEqual(plates.filter((p) => runs.includes(p))); // and it is still sorted so

  await page.getByRole("combobox", { name: "Show notes of" }).selectOption({ label: "Cipher reading" });
  const names = await rows(page).locator(".kind").evaluateAll((all) => all.map((k) => k.textContent!));
  expect(new Set(names.map((n) => n.replace(/\s+/g, " ").trim()))).toEqual(new Set(["Cipher reading"]));
  await page.getByRole("combobox", { name: "Show notes on" }).selectOption({ label: runs[0]! });
  await search(page).fill("no note has this");
  await page.getByRole("button", { name: "Show all notes" }).click();
  await expect(rows(page)).toHaveCount(newest.length);
  await expect(rows(page).first()).toBeFocused();

  await goTo(page, "voynich-rosettes/notes"); // what was looked for in one exhibit does not hide notes in another
  await expect(page.getByRole("heading", { level: 1, name: "The Rosettes" })).toBeVisible();
  await expect(search(page)).toHaveValue("");
});

test("several notes get a reading or a tag, or go, in one act that Undo takes back", async ({ page }) => {
  await keepExample(page, "notes");
  const before = await storedNotes(page);
  const ids = await pick(page, 0, 2, 3);
  const was = await stored(page, ids);

  await tray(page).getByRole("button", { name: "Move to a reading" }).click();
  await page.getByRole("menuitem", { name: /Cipher reading/ }).click();
  await expect.poll(async () => new Set((await stored(page, ids)).map((n) => n.reading)).size).toBe(1);
  await expect(page.getByText(/^Moved \d notes to “Cipher reading”\.$/)).toBeVisible();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => stored(page, ids)).toEqual(was);

  await tagField(page).fill("harbour");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored(page, ids)).every((n) => n.tags.includes("harbour"))).toBe(true);
  await expect(tagField(page)).toBeFocused();
  await expect(rows(page).first()).toContainText("#harbour");

  await tray(page).getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await storedNotes(page)).length).toBe(before.length - 3);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeFocused();
  await page.keyboard.press("Control+z"); // the delete
  await expect.poll(async () => (await storedNotes(page)).length).toBe(before.length);
  await page.keyboard.press("Control+z"); // the tag
  await expect.poll(() => storedNotes(page)).toEqual(before);
  await page.reload();
  await expect(rows(page)).toHaveCount(before.length);
});

// ⌘Z in the editor goes through the acts on this page and the note changes in one order, and each takes back its own change only.
const comment = (page: Page) => page.locator(".note-editor-region").getByRole("textbox").first();
async function write(page: Page, id: string, text: string) {
  await list(page).locator(`[data-note-id="${id}"]`).click();
  await comment(page).fill(text);
  await comment(page).blur();
  await expect.poll(async () => (await oneStored(page, id)).text).toBe(text);
}
for (const act of ["tag", "reading"] as const) {
  test(`⌘Z in the editor takes back the ${act} that was given on this page in its turn, and nothing else of the note`, async ({ page }) => {
    await keepExample(page, "notes");
    const [x, y] = await pick(page, 0, 1);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await write(page, x!, "First text");
    await page.goBack();
    await pick(page, 0);
    if (act === "tag") { await tagField(page).fill("harbour"); await page.keyboard.press("Enter"); }
    else { await tray(page).getByRole("button", { name: "Move to a reading" }).click(); await page.getByRole("menuitem", { name: /Hoax reading/ }).click(); }
    const given = (n: { tags: string[]; reading?: string }) => (act === "tag" ? n.tags.includes("harbour") : n.reading === "hoax");
    await expect.poll(async () => given(await oneStored(page, x!))).toBe(true);
    await page.getByRole("button", { name: "Done", exact: true }).click();
    await write(page, y!, "Other text");
    const now = async () => { const [a, b] = await Promise.all([oneStored(page, x!), oneStored(page, y!)]); return [a.text === "First text", given(a), b.text === "Other text"]; };
    for (const left of [[true, true, false], [true, false, false], [false, false, false]]) {
      await page.keyboard.press("ControlOrMeta+z");
      await expect.poll(now).toEqual(left);
    }
    await page.reload();
    expect(await now()).toEqual([false, false, false]);
  });
}

for (const act of ["Move to", "Delete"] as const) {
  test(`after “${act}” and the removal of its reading, Undo brings the reading back first, and then the note in it`, async ({ page }) => {
    await keepExample(page, "notes");
    await page.getByRole("combobox", { name: "Show notes of" }).selectOption({ label: "Cipher reading" });
    const cipher = (await storedNotes(page)).filter((n) => n.reading === "cipher").map((n) => n.id).sort();
    const [x] = await pick(page, 0);
    if (act === "Delete") await tray(page).getByRole("button", { name: "Delete" }).click();
    else { await tray(page).getByRole("button", { name: "Move to a reading" }).click(); await page.getByRole("menuitem", { name: /Hoax reading/ }).click(); }
    await expect.poll(async () => (await stored(page, [x!]))[0]?.reading).not.toBe("cipher");
    const dialog = page.getByRole("dialog", { name: "Readings" });
    const toReadings = async () => {
      await page.evaluate(() => { location.hash = location.hash.replace("/notes", ""); });
      await page.locator("[data-plate-id]").first().click();
      await page.getByRole("button", { name: /Manage readings/i }).click();
    };
    await toReadings();
    await dialog.getByRole("button", { name: "Remove reading Cipher reading" }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await toNotes(page);
    await expect(page.getByText("Removed the reading “Cipher reading”.")).toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(async () => (await storedNotes(page)).filter((n) => n.reading === "cipher").map((n) => n.id).sort()).toEqual(cipher.filter((id) => id !== x));
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await storedNotes(page)).filter((n) => n.reading === "cipher").map((n) => n.id).sort()).toEqual(cipher);
  });
}

test("the Undo of a tag is no edit: the note keeps its editor and its time", async ({ page }) => {
  await keepExample(page, "notes");
  const before = await storedNotes(page);
  const ids = await pick(page, 0, 3);
  await tagField(page).fill("harbour");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await stored(page, ids)).every((n) => n.tags.includes("harbour"))).toBe(true);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => storedNotes(page)).toEqual(before);
});

test("the keyboard stays on the page when an act takes the last row out of the list", async ({ page }) => {
  await keepExample(page, "notes");
  await page.getByRole("combobox", { name: "Show notes of" }).selectOption({ label: "Cipher reading" });
  const count = await rows(page).count();
  const move = async (at: number[]) => {
    const ids = await pick(page, ...at);
    await tray(page).getByRole("button", { name: "Move to a reading" }).click();
    await page.getByRole("menuitem", { name: /Hoax reading/ }).click();
    await expect.poll(async () => (await stored(page, ids)).every((n) => n.reading === "hoax")).toBe(true);
  };
  await move([0]);
  await expect(rows(page)).toHaveCount(count - 1);
  await expect(rows(page).first()).toBeFocused();
  await move([...Array(count - 1).keys()]);
  await expect(page.getByRole("button", { name: "Show all notes" })).toBeFocused();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(rows(page).first()).toBeFocused();
});

test("a filter takes hidden notes out of the selection, so Delete never removes one that is not on the screen", async ({ page }) => {
  await keepExample(page, "notes");
  const before = (await storedNotes(page)).length;
  await pick(page, 0, 1, 2);
  await search(page).fill(await rows(page).nth(1).locator(".text").innerText().then((t) => t.slice(0, 30)));
  await expect(rows(page)).toHaveCount(1);
  await expect(tray(page)).toContainText("1 selected");
  await tray(page).getByRole("button", { name: "Delete" }).click();
  await expect.poll(async () => (await storedNotes(page)).length).toBe(before - 1);
});

// The tag is the one text on this page that is stored. It is given when the author leaves the field, so a page that
// changes under it must ask for it first (typed-text.ts).
test.describe("a tag that is still being typed is on the notes that were selected, and on no other", () => {
  async function typeTag(page: Page): Promise<string[]> {
    await keepExample(page, "notes");
    const ids = await pick(page, 1, 4);
    await tagField(page).click();
    await page.keyboard.type("halftyped");
    await expect(tagField(page)).toBeFocused();
    return ids;
  }
  const tagged = async (page: Page) => (await storedNotes(page)).filter((n) => n.tags.includes("halftyped")).map((n) => n.id).sort();

  for (const [to, leave] of [
    ["another page of the exhibit", (page: Page) => goTo(page, `${COPY}/about`)],
    ["another exhibit", (page: Page) => goTo(page, "voynich-rosettes/notes")],
    ["the library", (page: Page) => goTo(page, "")],
    ["where Back leads", (page: Page) => page.goBack()],
    ["a reload", (page: Page) => page.reload()],
  ] as const) {
    test(`when the author goes to ${to}`, async ({ page }) => {
      const ids = await typeTag(page);
      await leave(page);
      await expect.poll(() => tagged(page)).toEqual([...ids].sort());
      await goTo(page, `${COPY}/notes`);
      await expect(list(page).getByText("#halftyped")).toHaveCount(2);
    });
  }
  test("when another tab takes over", async ({ page: a, context }) => {
    const ids = await typeTag(a);
    const b = await context.newPage();
    await b.goto(a.url());
    await b.getByRole("button", { name: "Take over editing" }).click();
    await expect(a.getByRole("button", { name: "Take over editing" })).toBeVisible();
    await a.close();
    await b.reload(); // at the latest, the next start stores it
    await expect.poll(() => tagged(b)).toEqual([...ids].sort());
  });
});

test("an example shows its four pages to read, and a copy opens on the page where it was asked for", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading/notes");
  await expect(tabs(page).getByRole("link")).toHaveText([/^Items \d+$/, /^Notes \d+$/, /^Narrative \d+$/, "About"]);
  await expect(rows(page).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/notes$`));
  await expect(page.getByRole("button", { name: "Select", exact: true })).toBeVisible();
});

test("an exhibit without notes says how to write one; with one note there is nothing to search", async ({ page }) => {
  await openLocalArticle(page);
  const item = page.url();
  await page.getByRole("link", { name: /^Items/ }).click();
  await toPage(page, "Notes");
  await page.getByRole("link", { name: "Open an item to write the first note" }).click();
  await expect(page.getByRole("group", { name: "Items — reading order" })).toBeVisible();
  await page.goto(item);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("The only one");
  await goTo(page, `${new URL(item).hash.split("/")[1]}/notes`);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText("The only one");
  await expect(search(page)).toHaveCount(0);
});

test("search, menus and Select have the same places as on the Items page, at every width", async ({ page }) => {
  await keepExample(page, "notes");
  const places = async () => {
    const [field, menu, select] = await Promise.all([page.locator("main .search-field"), page.locator("main .sort-field").first(), page.getByRole("button", { name: "Select", exact: true })].map(async (l) => (await l.boundingBox())!));
    const row = (a: { y: number; height: number }, b: { y: number; height: number }) => Math.sign(Math.round((a.y + a.height / 2 - b.y - b.height / 2) / 8));
    return { searchLeft: field!.x, menuLeft: menu!.x, menuHeight: menu!.height, selectHeight: select!.height, searchToMenu: row(field!, menu!), selectToMenu: row(select!, menu!), selectAfterMenus: select!.x > menu!.x };
  };
  for (const width of [1440, 1000, 700, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await tabs(page).getByRole("link", { name: /^Notes/ }).click();
    await expect(search(page)).toBeVisible();
    const notes = await places();
    await tabs(page).getByRole("link", { name: /^Items/ }).click();
    await expect(page.getByRole("searchbox", { name: "Search items" })).toBeVisible();
    expect(notes, `at ${width} px`).toEqual(await places());
  }
});

test("on a phone the header is one row, the list starts near the top, and Back finds the row", async ({ page }) => {
  await keepExample(page, "notes");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  const links = await tabs(page).getByRole("link").evaluateAll((all) => all.map((a) => a.getBoundingClientRect()).map((r) => [r.top, r.right]));
  expect(new Set(links.map(([top]) => top)).size).toBe(1);
  expect(Math.max(...links.map(([, right]) => right!))).toBeLessThanOrEqual(390);
  expect((await rows(page).first().boundingBox())!.y).toBeLessThan(844 / 4);
  for (const width of [390, 320]) { // each filter says what it is, in full
    await page.setViewportSize({ width, height: 844 });
    expect(await page.locator(".tools select").evaluateAll((all) => all.filter((s) => {
      const select = s as HTMLSelectElement, css = getComputedStyle(select), pen = document.createElement("canvas").getContext("2d")!;
      pen.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
      return pen.measureText(select.selectedOptions[0]!.text).width > select.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    }).map((s) => (s as HTMLSelectElement).selectedOptions[0]!.text)), `at ${width} px`).toEqual([]);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const far = rows(page).nth(30);
  await far.scrollIntoViewIfNeeded();
  await far.click();
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/o/`));
  await page.goBack();
  await expect(far).toBeFocused();
  await expect(far).toBeInViewport();
});
