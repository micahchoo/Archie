// One spreadsheet for all exhibits, and tags for items of several: what is stored is compared with what the person did.
import { cpSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";
import { readStored } from "./stored-text.js";

test.fixme(true, "waits for the line onlibrarydetails in App.svelte (wiring commit): take this line away with it");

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
  await expect(dialog.getByText("1 row can mean more than one item: add a column with the name of the exhibit.")).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByRole("button", { name: "Import", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Use another list" }).click();
  await take("Folder,File name,Title\n1961 Choir,IMG_0001.jpg,The choir\n1922 First Communion,IMG_0001.jpg,The communion\n1979 Fair,IMG_0001.jpg,The fair\n1999 Fete,IMG_0001.jpg,The fete\n");
  await expect(dialog.getByText("3 items in 3 exhibits change")).toBeVisible();
  await expect(dialog.getByText("1 row is about “1999 Fete”, and no exhibit here has that name.")).toBeVisible();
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
  await expect(bar.getByText("2 selected, 1 not in this search")).toBeVisible();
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
