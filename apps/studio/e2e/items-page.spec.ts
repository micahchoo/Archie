// The Items page with many items: to add, find, move, name and check them without losing the place.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { storedExhibits } from "./stored-text.js";

test.setTimeout(60_000);
const picture = readFileSync(resolve(process.cwd(), "public/voynich/script.jpg"));
const items = (page: Page) => page.locator("main [data-plate-id]");
const item = (page: Page, name: string) => page.locator(`main [data-plate-id][title="${name}"]`);
const order = (page: Page) => items(page).evaluateAll((all) => all.map((i) => i.getAttribute("title")!));
const view = (page: Page) => page.getByRole("combobox", { name: "View items as" });
const show = (page: Page) => page.getByRole("combobox", { name: "Show items" });
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const topOf = (page: Page, name: string) => item(page, name).evaluate((el) => el.getBoundingClientRect().top);
const names = (n: number) => Array.from({ length: n }, (_, i) => `scan_${String(i + 1).padStart(2, "0")}`);

async function exhibitOf(page: Page, n: number) {
  await page.goto("/studio/");
  await page.getByRole("button", { name: "New exhibit" }).click();
  await chooseFiles(page, names(n).map((name) => ({ name: `${name}.jpg`, mimeType: "image/jpeg", buffer: picture })));
  await page.getByRole("textbox", { name: "Exhibit title" }).fill("Scans");
  await page.getByRole("button", { name: "Create exhibit" }).click();
  await expect(items(page)).toHaveCount(n, { timeout: 30_000 });
  await expect(page.locator(".ingest-bar progress")).toHaveCount(0);
}
/** The page is still: the pointer can be put on an item. */
async function settled(page: Page) {
  await page.evaluate(async () => {
    for (let was = -1, same = 0; same < 3; ) { await new Promise(requestAnimationFrame); same = scrollY === was ? same + 1 : 0; was = scrollY; }
  });
}

test("an item goes far with one drag, and Undo brings it back", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await exhibitOf(page, 36);
  for (const as of ["comfortable", "list"]) {
    await view(page).selectOption(as);
    await item(page, "scan_35").scrollIntoViewIfNeeded();
    await settled(page);
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(400);
    const from = (await (as === "list" ? page.getByRole("button", { name: "Reorder scan_35" }) : item(page, "scan_35")).boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2, 30, { steps: 5 }); // held at the top edge, the page comes to it
    await expect.poll(() => page.evaluate(() => scrollY), { timeout: 10_000 }).toBe(0);
    const to = (await item(page, "scan_03").boundingBox())!;
    await page.mouse.move(to.x + 5, to.y + 4, { steps: 3 });
    await expect(page.getByText("Position 3", { exact: true })).toBeVisible();
    await page.mouse.up();
    await expect.poll(() => order(page).then((o) => o.slice(0, 4))).toEqual(["scan_01", "scan_02", "scan_35", "scan_03"]);
    await expect.poll(async () => (await storedExhibits(page)).find((e) => e.title === "Scans")!.objects[2]).toBe("scan_35");
    await undo(page).click();
    await expect.poll(() => order(page)).toEqual(names(36));
    await expect(item(page, "scan_35")).toBeFocused();
  }
});

test("Escape ends a drag, and a press with an unsteady hand is not one", async ({ page }) => {
  await exhibitOf(page, 4);
  const box = (await item(page, "scan_01").boundingBox())!, to = (await item(page, "scan_03").boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(to.x + 150, to.y + 40, { steps: 4 });
  await expect(page.getByText("Position 3", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Position 3", { exact: true })).toHaveCount(0);
  await page.mouse.move(box.x + 60, box.y + 60);
  await page.mouse.up(); // on the item itself, and still not a press on it
  await expect(items(page)).toHaveCount(4);
  expect(await order(page)).toEqual(names(4));
  await page.mouse.move(box.x + 40, box.y + 40);
  await page.mouse.down();
  await page.mouse.move(box.x + 43, box.y + 42);
  await page.mouse.up();
  await expect(page.getByLabel("Item name")).toHaveValue("scan_01");
});

test("the chosen items go to a position by its number, on a phone too", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await exhibitOf(page, 24);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const acts = page.getByRole("toolbar", { name: "Selection actions" });
  await expect(acts.getByRole("button", { name: /Remove|Rights|Move/ })).toHaveCount(0); // nothing to do with nothing
  await item(page, "scan_20").click();
  await item(page, "scan_22").click();
  const tops = await acts.locator(".acts button").evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)));
  expect(new Set(tops).size).toBe(1); // all acts in one row
  await acts.getByRole("spinbutton", { name: /^Move to position/ }).fill("3");
  await page.keyboard.press("Enter");
  await expect.poll(() => order(page).then((o) => o.slice(0, 5))).toEqual(["scan_01", "scan_02", "scan_20", "scan_22", "scan_03"]);
  await expect(page.getByText("2 items moved to position 3.")).toBeVisible();
  await expect(item(page, "scan_20")).toBeInViewport(); // the page goes with them
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await page.getByRole("combobox", { name: "Sort items" }).selectOption("name");
  await expect(acts.getByRole("button", { name: "Move to position…" })).toBeVisible(); // it leads to the reading order
});

test("a row moves with the keys over the whole list, and keeps the keyboard", async ({ page }) => {
  await exhibitOf(page, 24);
  await view(page).selectOption("list");
  const grip = page.locator("[data-row] .grip").nth(21);
  await grip.focus();
  for (const key of ["Enter", "Home", "ArrowDown", "ArrowDown", "Enter"]) await page.keyboard.press(key);
  await expect.poll(() => order(page).then((o) => o.slice(0, 4))).toEqual(["scan_01", "scan_02", "scan_22", "scan_03"]);
  await expect(page.getByRole("button", { name: "Reorder scan_22" })).toBeFocused();
  await expect(page.getByRole("button", { name: "Reorder scan_22" })).toBeInViewport();
});

test("Back puts the item where it was, in the grid and in the list; after Next it shows the last one", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 600 });
  await exhibitOf(page, 60);
  for (const as of ["comfortable", "list"]) {
    await view(page).selectOption(as);
    await item(page, "scan_40").scrollIntoViewIfNeeded();
    await settled(page);
    const top = await topOf(page, "scan_40");
    expect(await page.evaluate(() => scrollY)).toBeGreaterThan(600);
    await item(page, "scan_40").click();
    await expect(page.getByLabel("Item name")).toHaveValue("scan_40");
    await page.goBack();
    await expect(item(page, "scan_40")).toBeFocused();
    await settled(page);
    expect(Math.abs(await topOf(page, "scan_40") - top)).toBeLessThan(3);
  }
  await page.setViewportSize({ width: 1300, height: 700 }); // room for the column of all items
  await item(page, "scan_40").click();
  await page.getByRole("navigation", { name: "All items" }).getByRole("button", { name: /scan_58/ }).click();
  await expect(page.getByLabel("Item name")).toHaveValue("scan_58");
  await page.getByRole("link", { name: /^Items/ }).click();
  await expect(item(page, "scan_58")).toBeFocused();
  await expect(item(page, "scan_58")).toBeInViewport();
});

test("a folder of scans gets its names one after another", async ({ page }) => {
  await exhibitOf(page, 5);
  await page.getByRole("button", { name: "Details — scan_01" }).click();
  const drawer = page.getByRole("dialog", { name: "Item details" }), title = drawer.getByPlaceholder("Name this item");
  await expect(title).toBeFocused();
  for (const name of ["Harbour", "Market", "Church"]) {
    await page.keyboard.type(name);
    await page.keyboard.press("Enter");
  }
  await expect(title).toHaveValue("scan_04");
  await expect(drawer.getByText("4 of 5")).toBeVisible();
  await drawer.getByRole("button", { name: "Previous item" }).click();
  await expect(title).toHaveValue("Church");
  await page.keyboard.press("Escape");
  expect(await order(page)).toEqual(["Harbour", "Market", "Church", "scan_04", "scan_05"]);
  await expect.poll(async () => (await storedExhibits(page)).find((e) => e.title === "Scans")!.objects.slice(0, 3)).toEqual(["Harbour", "Market", "Church"]);
});

test("a folder of scans gets its dates one after another, and the window stays on Metadata", async ({ page }) => {
  await exhibitOf(page, 4);
  await page.getByRole("button", { name: "Details — scan_01" }).click();
  const drawer = page.getByRole("dialog", { name: "Item details" }), tab = drawer.getByRole("tab", { name: /^Metadata/ }), date = drawer.getByRole("textbox", { name: "Date", exact: true });
  await tab.click();
  await date.click();
  for (const day of ["1923", "May 1924", "c. 1925"]) {
    await expect(date).toBeFocused();
    await page.keyboard.type(day);
    await page.keyboard.press("Enter");
    await expect(date).not.toHaveValue(day);
  }
  await expect(drawer.getByText("4 of 4")).toBeVisible();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Shift+Enter");
  await expect(date).toHaveValue("c. 1925");
  await drawer.getByRole("button", { name: "Previous item" }).click();
  await expect(date).toHaveValue("May 1924");
  await expect(date).toBeVisible();
  await expect.poll(async () => page.evaluate(async () => {
    const meta = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta().catch(() => null);
    return meta?.exhibits.find((e: any) => e.title === "Scans").objects.map((o: any) => o.metadata?.[0]?.value ?? "");
  })).toEqual(["1923", "May 1924", "c. 1925", ""]);
});

test("Enter in a field that the next item does not have still leads to that item", async ({ page }) => {
  await exhibitOf(page, 2);
  await page.getByRole("button", { name: "Details — scan_01" }).click();
  const drawer = page.getByRole("dialog", { name: "Item details" }), tab = drawer.getByRole("tab", { name: /^Metadata/ });
  await tab.click();
  await drawer.getByRole("button", { name: "Add a field" }).click();
  await page.keyboard.type("Shelf");
  await drawer.getByRole("option", { name: /Custom label/ }).click();
  await expect(drawer.getByRole("textbox", { name: "Shelf" })).toBeFocused();
  await page.keyboard.type("B 12");
  await page.keyboard.press("Enter");
  await expect(drawer.getByText("2 of 2")).toBeVisible();
  await expect(tab).toBeFocused();
});

test("what an item lacks is on the item, and the page can show only those", async ({ page }) => {
  let there = true; // a link to nothing is not added, so this picture goes away later
  await page.route("https://example.test/**", (route) => there
    ? route.fulfill({ path: resolve(process.cwd(), "public/voynich/script.jpg"), headers: { "Cache-Control": "no-store" } })
    : route.abort());
  await exhibitOf(page, 3);
  await page.getByRole("button", { name: "Add media" }).click();
  await page.getByText("From a link", { exact: true }).click();
  await page.locator("#linkUrl").fill("https://example.test/lost.jpg");
  await page.getByRole("dialog").getByRole("button", { name: "Add to exhibit", exact: true }).click();
  await expect(items(page)).toHaveCount(4, { timeout: 20_000 });
  await expect(page.getByText(/^Added “/)).toBeVisible();
  there = false;
  await page.reload();
  const lost = page.locator("main [data-row]").nth(3);
  await expect(lost).toContainText("No name");
  await expect(page.locator("main [data-row]").filter({ hasText: "No notes" })).toHaveCount(0); // said once, in the menu
  await expect(show(page).getByRole("option", { name: "No notes (4)" })).toBeAttached();
  await expect(lost).toContainText("Picture does not load");
  await expect(page.getByText("Picture does not load").filter({ visible: true })).toHaveCount(1);

  await show(page).selectOption({ label: "No name (1)" });
  await expect(items(page)).toHaveCount(1);
  await expect(page.getByText("1 of 4", { exact: true })).toBeVisible();
  await expect(page.getByText(/^Reordering is off while only some items are shown/)).toBeVisible();
  await items(page).first().click(); // give it a name where it is opened, and come back to an empty view
  await page.getByLabel("Item name").fill("Found");
  await page.getByLabel("Item name").press("Tab");
  await page.getByRole("link", { name: /^Items/ }).click();
  await expect(page.getByText("Every item has a name.")).toBeVisible();
  await page.getByRole("button", { name: "Show all items" }).click();
  await expect(items(page)).toHaveCount(4);
});

test("files that are dropped on the page are added to the exhibit", async ({ page }) => {
  await exhibitOf(page, 2);
  const data = await page.evaluateHandle((b64) => {
    // A made-up drop has no entries, which a real one has.
    DataTransferItem.prototype.webkitGetAsEntry = function () {
      const file = this.getAsFile()!;
      return { isFile: true, name: file.name, file: (done: (f: File) => void) => done(file) } as unknown as FileSystemEntry;
    };
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), t = new DataTransfer();
    t.items.add(new File([bytes], "dropped.jpg", { type: "image/jpeg" }));
    return t;
  }, picture.toString("base64"));
  await page.dispatchEvent("main.overview", "dragover", { dataTransfer: data });
  await page.dispatchEvent("main.overview", "drop", { dataTransfer: data });
  await expect(item(page, "dropped")).toBeVisible({ timeout: 20_000 });
  expect(await order(page)).toEqual(["scan_01", "scan_02", "dropped"]);
});

for (const [device, width] of [["a computer", 1200], ["a phone", 390]] as const)
  test(`from an image on the library's wall, Back is one step, on ${device}`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await exhibitOf(page, 3);
    const toLibrary = page.locator("header .back");
    const image = page.getByRole("button", { name: /scan_02/ }).first();
    await toLibrary.click();
    await page.getByRole("button", { name: /^All items/ }).click();
    for (const back of [() => page.goBack(), () => toLibrary.click()]) {
      await image.click();
      await expect(page.getByLabel("This item and its notes")).toBeVisible();
      await expect(page).toHaveURL(/\/o\//);
      await back();
      await expect(page.getByRole("button", { name: /^All items/ })).toHaveAttribute("aria-pressed", "true");
      await expect(image).toBeFocused();
    }
  });

test("a recording says what it is", async ({ page }) => {
  await exhibitOf(page, 1);
  const wav = Buffer.alloc(844, 128);
  wav.write("RIFF", 0); wav.writeUInt32LE(836, 4); wav.write("WAVEfmt ", 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28); wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34); wav.write("data", 36); wav.writeUInt32LE(800, 40);
  await page.getByRole("button", { name: "Add media" }).click();
  await chooseFiles(page, [{ name: "talk.wav", mimeType: "audio/wav", buffer: wav }]);
  await page.getByRole("dialog").getByRole("button", { name: /^Add/ }).click();
  await expect(page.locator('[data-row]:has([title="talk"]) .frame')).toHaveText("Audio");
  await item(page, "scan_01").click();
  await expect(page.getByRole("navigation", { name: "All items" }).locator("[title=talk] .thumb")).toHaveText("Audio");
});

/** Details from a spreadsheet: one line for each item, in the order of the page. */
async function giveDetails(page: Page, columns: string, lines: string[]) {
  const ids = await items(page).evaluateAll((all) => all.map((i) => i.getAttribute("data-plate-id")!));
  await page.getByRole("button", { name: "Add media" }).click();
  await page.getByRole("button", { name: "Import metadata…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import metadata" });
  await dialog.locator("input[type=file]").setInputFiles({ name: "details.csv", mimeType: "text/csv",
    buffer: Buffer.from([`archie_id,${columns}`, ...lines.map((line, i) => `${ids[i]},${line}`)].join("\n")) });
  await dialog.getByRole("button", { name: /^Import \d+ items?$/ }).click();
  await expect(dialog).toHaveCount(0);
}
const find = (page: Page) => page.getByRole("searchbox", { name: "Search items" });
const sort = (page: Page) => page.getByRole("combobox", { name: "Sort items" });

test("the search reads the description and the details, and the date gives an order", async ({ page }) => {
  await exhibitOf(page, 5);
  await giveDetails(page, "Description,Date", ["A letter,undated", "The old mill,3 May 1887", ",c. 1890", "A letter,", ",1887"]);
  await find(page).fill("mill");
  await expect.poll(() => order(page)).toEqual(["scan_02"]);
  await expect(page.locator("main [data-row]")).toContainText("The old mill");
  await find(page).fill("1887");
  await expect.poll(() => order(page)).toEqual(["scan_02", "scan_05"]);
  await find(page).fill("");
  await sort(page).selectOption({ label: "Date" });
  await expect.poll(() => order(page)).toEqual(["scan_05", "scan_02", "scan_03", "scan_01", "scan_04"]);
  await expect(page.locator("main [data-row]").nth(1)).toContainText("3 May 1887"); // the order explains itself
  await expect(page.locator("main [data-row]").nth(4)).toContainText("No date");
  await page.getByRole("button", { name: "Keep this order" }).click();
  await expect(page.getByText("Visitors now get the items in the order of their dates. 2 items without a clear date are last, in the order that they had.")).toBeVisible();
  await expect(sort(page)).toHaveValue("reading");
  await undo(page).click();
  await expect.poll(() => order(page)).toEqual(names(5));
});

test("the chosen items get a tag, are found by it, and Undo takes it away again", async ({ page }) => {
  await exhibitOf(page, 5);
  await giveDetails(page, "Subject,Creator", ["Letters,Anna", ",Anna", ",Anna", ",Anna", ",Anna"]);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const name of ["scan_01", "scan_02", "scan_04"]) await item(page, name).click();
  const open = page.getByRole("button", { name: "Add tags…" }), dialog = page.getByRole("dialog", { name: "Add tags to 3 items" });
  const tags = dialog.getByRole("textbox", { name: "Tags (comma-separated)" });
  await open.click();
  await expect(tags).toBeFocused();
  await tags.fill("Harbour, flood");
  await dialog.getByRole("button", { name: "Letters" }).click(); // used in this exhibit already
  await tags.press("Enter");
  await expect(dialog).toHaveCount(0);
  const subjects = () => page.evaluate(async () => {
    const meta = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta();
    return meta.exhibits.find((e: any) => e.title === "Scans").objects.map((o: any) => (o.metadata ?? []).map((m: any) => m.value).join());
  });
  await expect.poll(subjects).toEqual(["Letters,Harbour,flood,Anna", "Anna,Letters,Harbour,flood", "Anna", "Anna,Letters,Harbour,flood", "Anna"]
    .map((line) => expect.stringMatching(new RegExp(`^${line.split(",").map((w) => `(?=.*${w})`).join("")}.{${line.length}}$`)))); // each one time
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await find(page).fill("harbour");
  await expect.poll(() => order(page)).toEqual(["scan_01", "scan_02", "scan_04"]);
  await undo(page).click();
  await expect(page.getByText("No items match “harbour”.")).toBeVisible();
  await expect.poll(subjects).toEqual([expect.stringMatching(/^(Letters,Anna|Anna,Letters)$/), "Anna", "Anna", "Anna", "Anna"]);
});

test("Escape in a small menu of the details closes only that menu", async ({ page }) => {
  await exhibitOf(page, 2);
  await giveDetails(page, "Creator,Rights", ["Anna,https://opendatacommons.org/licenses/odbl/1-0/"]);
  await page.getByRole("button", { name: "Details — scan_01" }).click();
  const drawer = page.getByRole("dialog", { name: "Item details" });
  await expect(drawer.getByRole("combobox", { name: "Licence" }).locator("option:checked")).toHaveText("ODbL 1.0"); // not in the menu's own list
  await expect(drawer.getByPlaceholder("A short description of this item")).toBeVisible();
  await drawer.getByRole("tab", { name: /Metadata/ }).click();
  await drawer.getByRole("button", { name: "Add a field" }).click();
  await expect(drawer.getByRole("option", { name: /^Tags/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer.getByRole("listbox")).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: "Add a field" })).toBeFocused();
  await drawer.getByRole("button", { name: "More actions for Creator" }).click();
  await page.keyboard.press("Escape");
  await expect(drawer.getByRole("menu")).toHaveCount(0);
  await expect(drawer.getByRole("button", { name: "More actions for Creator" })).toBeFocused();
  await page.keyboard.press("Enter");
  await drawer.getByRole("menuitem", { name: "Rename field…" }).click();
  await page.keyboard.press("Escape");
  await expect(drawer.getByRole("textbox", { name: "Field name" })).toHaveCount(0);
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toHaveCount(0);
});
