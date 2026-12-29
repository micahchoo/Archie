// One spreadsheet for all exhibits, and tags for items of several: what is stored is compared with what the person did.
import { cpSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";
import { readStored } from "./stored-text.js";

const FOLDERS = ["1922 First Communion", "1961 Choir", "1979 Fair"];
const shot = async (page: Page, name: string) => { if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/${name}.png` }); };
const tiles = (page: Page) => page.locator("main .tile");

/** Three folders, each with an IMG_0001.jpg, as three exhibits; then All items. */
async function threeExhibits(page: Page, info: TestInfo) {
  const folder = info.outputPath("archive");
  for (const name of FOLDERS) {
    mkdirSync(join(folder, name), { recursive: true });
    cpSync(resolve(process.cwd(), "public/voynich/script.jpg"), join(folder, name, "IMG_0001.jpg"));
  }
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, folder);
  await page.getByRole("button", { name: "Create 3 exhibits" }).click();
  await page.getByRole("button", { name: /^All items/ }).click();
  await expect(tiles(page).first()).toBeVisible();
}

async function otherTabTakesOver(page: Page) {
  const other = await page.context().newPage(), take = other.getByRole("button", { name: "Take over editing" });
  await other.goto("/studio/");
  await take.click();
  await expect(take).toHaveCount(0);
  await page.bringToFront();
  await expect(page.getByText("You can only read here.")).toBeVisible();
}

/** Of each own exhibit: its title, and of its items the title and the tags, from library.json. */
const stored = (page: Page) => readStored(() => page.evaluate(async (folders) => {
  const root = await navigator.storage.getDirectory(), project = await root.getDirectoryHandle("archie-demo-project");
  const library = JSON.parse(await (await (await project.getFileHandle("library.json")).getFile()).text());
  return Object.fromEntries(library.exhibits.filter((e: any) => folders.includes(e.title)).map((e: any) => [e.title,
    e.objects.map((o: any) => [o.label, ...(o.metadata ?? []).filter((m: any) => m.property === "dcterms:subject").map((m: any) => m.value)].join(" · ")).join()]));
}, FOLDERS));

test("one list changes the items of three exhibits, and one Undo takes it back", async ({ page }, info) => {
  await threeExhibits(page, info);
  const before = { "1922 First Communion": "IMG_0001", "1961 Choir": "IMG_0001", "1979 Fair": "IMG_0001" };
  const after = { "1922 First Communion": "The communion", "1961 Choir": "The choir", "1979 Fair": "The fair" };
  await expect.poll(() => stored(page)).toEqual(before);

  await page.getByRole("button", { name: "Import metadata…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import metadata" });
  const take = (csv: string) => dialog.locator("input[type=file]").setInputFiles({ name: "all.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await take("File name,Title\nIMG_0001.jpg,Which?\n");
  await expect(dialog.getByText("Left out 1 row: it can mean more than one item. Add a column with the name of the exhibit.")).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Use another list" }).click();
  await take("Folder,File name,Title\n1961 Choir,IMG_0001.jpg,The choir\n1922 First Communion,IMG_0001.jpg,The communion\n1979 Fair,IMG_0001.jpg,The fair\n1999 Fete,IMG_0001.jpg,The fete\n");
  await expect(dialog.getByText("3 items in 3 exhibits change")).toBeVisible();
  await expect(dialog.getByText("Left out 1 row: it is about another exhibit or folder: “1999 Fete”.")).toBeInViewport({ ratio: 1 });
  for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await expect(dialog.getByText("Matched on Folder and File name together.")).toBeInViewport({ ratio: 1 });
    await shot(page, `library-list-${width}`);
  }
  await dialog.getByRole("button", { name: "Import 3 items" }).click();
  await expect(page.getByText("Updated 3 items in 3 exhibits from your spreadsheet.")).toBeVisible();
  await expect.poll(() => stored(page)).toEqual(after);

  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => stored(page)).toEqual(before);
  await page.reload();
  await expect(tiles(page).filter({ hasText: "IMG_0001" })).toHaveCount(3);
  expect(await stored(page)).toEqual(before);
});

test("items of two searches get one tag, and one Undo takes it back", async ({ page }, info) => {
  await threeExhibits(page, info);
  // Each search finds one item, by a title that it was given here.
  await page.getByRole("button", { name: "Import metadata…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import metadata" });
  await dialog.locator("input[type=file]").setInputFiles({ name: "all.csv", mimeType: "text/csv", buffer: Buffer.from("Folder,File name,Title,Tags\n1961 Choir,IMG_0001.jpg,Choir at sea,water\n1922 First Communion,IMG_0001.jpg,Communion,\n1979 Fair,IMG_0001.jpg,Fair,\n") });
  await dialog.getByRole("button", { name: "Import 3 items" }).click();

  const bar = page.getByRole("toolbar", { name: "Item selection" }), search = page.getByRole("searchbox", { name: "Search exhibits, items and notes" });
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await search.fill("sea");
  await expect(tiles(page)).toHaveCount(1);
  await tiles(page).first().click();
  await search.fill("communion");
  await expect(tiles(page)).toHaveText([/Communion/]);
  await tiles(page).first().click();
  await expect(bar.getByText("2 selected, 1 not shown")).toBeVisible();
  await shot(page, "library-select-1440");
  await bar.getByRole("button", { name: "Add tags…" }).click();
  const tags = page.getByRole("dialog", { name: "Add tags to 2 items" });
  await expect(tags.getByText("Used in this library")).toBeVisible();
  await tags.getByRole("button", { name: "water" }).click();
  await tags.getByLabel("Tags (comma-separated)").fill("people");
  await tags.getByRole("button", { name: "Add to 2 items" }).click();
  await expect.poll(() => stored(page)).toEqual({ "1922 First Communion": "Communion · water · people", "1961 Choir": "Choir at sea · water · people", "1979 Fair": "Fair" });
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => stored(page)).toEqual({ "1922 First Communion": "Communion", "1961 Choir": "Choir at sea · water", "1979 Fair": "Fair" });
});

test("a tag that was changed by hand stays after Undo, the rest of the item goes back, and the line says so", async ({ page }, info) => {
  await threeExhibits(page, info);
  await page.getByRole("button", { name: "Import metadata…" }).click();
  const list = page.getByRole("dialog", { name: "Import metadata" });
  await list.locator("input[type=file]").setInputFiles({ name: "all.csv", mimeType: "text/csv", buffer: Buffer.from("Folder,File name,Title,Date,Tags\n1961 Choir,IMG_0001.jpg,Choir at sea,1961,water; people\n1979 Fair,IMG_0001.jpg,The fair,1979,people\n") });
  await list.getByRole("button", { name: "Import 2 items" }).click();

  await page.getByRole("button", { name: /^Exhibits \d/ }).click();
  await page.getByRole("button", { name: /^1961 Choir/ }).first().click();
  await page.getByRole("button", { name: /^Details — Choir at sea/ }).click();
  await page.getByRole("tab", { name: /Metadata/ }).click();
  const values = page.getByRole("tabpanel").locator("input:visible, textarea:visible");
  await expect(values.nth(2)).toHaveValue("people");
  await values.nth(2).fill("singers");
  await values.nth(2).press("Tab");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Exhibits", exact: true }).first().click();
  await page.getByRole("button", { name: /^All items/ }).click();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0); // the change by hand is newer
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByText("“IMG_0001” keeps what you changed later.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0);
  await shot(page, "undo-kept");
  await expect.poll(() => stored(page)).toEqual({ "1922 First Communion": "IMG_0001", "1961 Choir": "IMG_0001 · singers", "1979 Fair": "IMG_0001" });
});

test("a window that is open while another tab takes over changes nothing, says so and stays", async ({ page }, info) => {
  await threeExhibits(page, info);
  const before = await stored(page), dialog = page.getByRole("dialog");
  await page.getByRole("button", { name: "Import metadata…" }).click();
  await dialog.locator("input[type=file]").setInputFiles({ name: "all.csv", mimeType: "text/csv", buffer: Buffer.from("Folder,File name,Title\n1961 Choir,IMG_0001.jpg,The choir\n") });
  await otherTabTakesOver(page);
  await dialog.getByRole("button", { name: "Import 1 item" }).click();
  for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await expect(dialog.getByRole("alert").filter({ hasText: "Nothing is changed." })).toBeInViewport({ ratio: 1 });
    await shot(page, `taken-over-${width}`);
  }
  await expect(dialog.getByText("“all.csv”: 1 row, 3 columns.")).toBeAttached();
  await page.keyboard.press("Escape");
  await expect(tiles(page).filter({ hasText: "The choir" })).toHaveCount(0);
  expect(await stored(page)).toEqual(before);
});

test("tags: the spelling in use, an exhibit found by its name, and a tab that lost its turn", async ({ page }, info) => {
  await threeExhibits(page, info);
  const list = page.getByRole("dialog", { name: "Import metadata" });
  await page.getByRole("button", { name: "Import metadata…" }).click();
  await list.locator("input[type=file]").setInputFiles({ name: "all.csv", mimeType: "text/csv", buffer: Buffer.from("Folder,File name,Tags\n1979 Fair,IMG_0001.jpg,wedding\n") });
  await list.getByRole("button", { name: "Import 1 item" }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search exhibits, items and notes" }).fill("choir");
  await expect(tiles(page)).toHaveCount(1);
  await tiles(page).first().click();
  await page.getByRole("toolbar", { name: "Item selection" }).getByRole("button", { name: "Add tags…" }).click();
  const tags = page.getByRole("dialog", { name: "Add tags to 1 item" });
  await tags.getByLabel("Tags (comma-separated)").fill("Wedding");
  await expect(tags.getByText("“Wedding” becomes “wedding”: that spelling is in use.")).toBeVisible();
  await shot(page, "tags-spelling");
  await otherTabTakesOver(page);
  await tags.getByRole("button", { name: "Add to 1 item" }).click();
  await expect(tags.getByRole("alert")).toContainText("Nothing is changed.");
  await expect(tags.getByLabel("Tags (comma-separated)")).toHaveValue("Wedding");
  await shot(page, "tags-taken-over");
});

test("the items stay where they are while they are chosen, also when their exhibit is the last one that changed", async ({ page }, info) => {
  await threeExhibits(page, info);
  await expect.poll(() => stored(page)).toMatchObject({ "1979 Fair": "IMG_0001" });
  const places = () => tiles(page).evaluateAll((all) => all.map((t) => (t as HTMLElement).dataset.exhibit));
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const before = await places();
  await tiles(page).last().click();
  await page.getByRole("toolbar", { name: "Item selection" }).getByRole("button", { name: "Add tags…" }).click();
  const tags = page.getByRole("dialog", { name: "Add tags to 1 item" });
  await tags.getByLabel("Tags (comma-separated)").fill("people");
  await tags.getByRole("button", { name: "Add to 1 item" }).click();
  await expect(page.getByText("Added “people” to 1 item in 1 exhibit.")).toBeVisible();
  expect(await places()).toEqual(before);
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await expect.poll(async () => (await places()).slice(0, 3)).toEqual([before.at(-1), ...before.slice(0, -1)]); // the last one that changed is first again
});

test("a list that was imported in one exhibit can be taken back after the person was in another", async ({ page }, info) => {
  await threeExhibits(page, info);
  await page.getByRole("button", { name: /^Exhibits/ }).first().click();
  await page.locator("button.card").filter({ hasText: "1961 Choir" }).click();
  await page.getByRole("button", { name: "Add media" }).click();
  await page.getByRole("button", { name: "Import metadata…" }).click();
  const dialog = page.getByRole("dialog", { name: "Import metadata" }), said = page.getByText("Updated 1 item from your spreadsheet.", { exact: true }), undo = page.getByRole("button", { name: "Undo", exact: true });
  await dialog.locator("input[type=file]").setInputFiles({ name: "choir.csv", mimeType: "text/csv", buffer: Buffer.from("File name,Title\nIMG_0001.jpg,The choir\n") });
  await dialog.getByRole("button", { name: "Import 1 item" }).click();
  await expect(said).toBeVisible();
  await expect.poll(() => stored(page)).toMatchObject({ "1961 Choir": "The choir" });
  for (const title of ["1979 Fair", "1961 Choir"]) {
    await page.getByRole("button", { name: "Exhibits" }).first().click();
    await expect(said).toBeVisible();
    await page.locator("button.card").filter({ hasText: title }).click();
    await expect(page.locator("[data-plate-id]")).toHaveCount(1);
    if (title === "1979 Fair") await expect(said).toHaveCount(0); // it is not about this one
  }
  await page.getByRole("button", { name: "Exhibits" }).first().click();
  await undo.click();
  await expect.poll(() => stored(page)).toMatchObject({ "1961 Choir": "IMG_0001" });
  await expect(said).toHaveCount(0);
});
