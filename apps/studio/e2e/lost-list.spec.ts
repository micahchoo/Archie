// The list of exhibits (library.json) is damaged or gone, and the work that it names is still in the browser. Archie
// stops at the start, changes nothing, and has ways on. After a new list, ordinary steps do not touch the old work.
import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { createLocalArticle } from "./local-article.js";
import { serveRosettes } from "./local-rosettes.js";
import { expectStored } from "./stored-text.js";
import { backToLibrary, libraryMenu, openExport, toPage } from "./exhibit-pages.js";

test.setTimeout(120_000);
const LIBRARY = "archie-demo-project", LIST = "library.json", LAST = "library.json.last", FOLDER = "picked";

/** Every file under `at`, with its size and a hash of its bytes. Archie can finish a write while this looks, and the
 *  file that the browser wrote it to is then gone: it looks again. */
const files = async (page: Page, at = LIBRARY): Promise<Record<string, string>> => {
  for (let tries = 0; ; tries++) {
    try { return await look(page, at); } catch (e) { if (tries === 5 || !String(e).includes("NotFoundError")) throw e; }
  }
};
const look = (page: Page, at: string): Promise<Record<string, string>> => page.evaluate(async (top) => {
  const out: Record<string, string> = {};
  const walk = async (dir: any, path: string) => {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "directory") { await walk(handle, `${path}${name}/`); continue; }
      const bytes = await (await handle.getFile()).arrayBuffer();
      const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
      out[path + name] = `${bytes.byteLength} ${[...hash.slice(0, 8)].map((b) => b.toString(16)).join("")}`;
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(top), "");
  return out;
}, at);
const read = (page: Page, name = LIST) => page.evaluate(async ([top, n]) =>
  (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle(top!)).getFileHandle(n!)).getFile()).text(), [LIBRARY, name]);
/** Null removes it. */
const putList = (page: Page, text: string | null) => page.evaluate(async ([top, name, t]) => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(top!);
  if (t === null) return dir.removeEntry(name!);
  const w = await (await dir.getFileHandle(name!, { create: true })).createWritable();
  await w.write(t!);
  await w.close();
}, [LIBRARY, LIST, text] as const);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const refusal = (page: Page) => page.getByRole("alert").filter({ hasText: "your list of exhibits, so it did not open your library" });
async function refuses(page: Page) {
  await page.reload();
  await expect(refusal(page)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: /New exhibit/ })).toHaveCount(0);
}
async function newList(page: Page) {
  await button(page, "Start a new list…").click();
  await button(page, "Start a new list").click();
  await expect(page.getByRole("button", { name: /New exhibit/ })).toBeVisible({ timeout: 30_000 });
}
async function writeNote(page: Page, text: string) {
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill(text);
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  await expectStored(page, text);
}
/** An exhibit “Letters” with five pictures and a note. Gives the text of its list. */
async function letters(page: Page): Promise<string> {
  await page.goto("/studio/");
  await page.evaluate(() => localStorage.setItem("archie.displayName.v1", "Tester")); // or the first note asks for a name
  await createLocalArticle(page, "Letters");
  await writeNote(page, "My own words");
  await toPage(page, "About");
  await backToLibrary(page);
  await expect(page.getByText("Letters", { exact: true })).toBeVisible();
  await page.waitForTimeout(1_200); // the date of the exhibit is stored half a second after its note
  return read(page);
}
async function keepRosettes(page: Page) {
  await serveRosettes(page);
  await page.goto("/studio/#/voynich-rosettes");
  await button(page, "Keep a copy").first().click();
  await expect(page).toHaveURL(/#\/voynich-rosettes-copy/, { timeout: 30_000 });
}
async function unusedRow(page: Page) {
  await page.getByRole("button", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "About this app" }).click();
  return page.getByRole("dialog", { name: "About this app" }).locator(".row", { hasText: "Unused media" });
}
const shot = async (page: Page, name: string) => {
  if (!process.env.SHOT) return;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.screenshot({ path: `${process.env.SHOT}/${name}-${width}.png` });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
};

test("a torn list: the start refuses, the download has the bytes, a repair opens all, and a new list leaves the work stored", async ({ page }) => {
  const list = await letters(page), torn = `${list.slice(0, list.length / 2)}é`;
  await putList(page, torn);
  const before = await files(page);
  await refuses(page);
  await expect(refusal(page)).toContainText("Do not clear the data of this site");
  await shot(page, "torn");
  const coming = page.waitForEvent("download");
  await button(page, "Download the damaged file").click();
  const file = await coming;
  expect(file.suggestedFilename()).toBe("archie-damaged-library.json");
  expect(await readFile((await file.path())!, "utf8")).toBe(torn);

  await button(page, "Start a new list…").dblclick(); // the second click must do nothing
  await button(page, "Cancel").click();
  await button(page, "Start a new list…").click();
  await expect(button(page, "Cancel")).toBeFocused();
  await shot(page, "torn-ask");
  await button(page, "Cancel").click();
  await expect(button(page, "Start a new list…")).toBeFocused();
  expect(await files(page)).toEqual(before);

  await putList(page, list);
  await button(page, "Reload").click();
  await expect(page.getByText("Letters", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expectStored(page, "My own words");
  expect(await read(page)).toBe(list);

  await putList(page, torn);
  await refuses(page);
  await newList(page);
  await expect(page.getByText("Letters", { exact: true })).toHaveCount(0);
  const { [LIST]: tornBytes, ...work } = before;
  expect(await files(page)).toMatchObject({ ...work, [`${LIST}.corrupt`]: tornBytes });
  const row = await unusedRow(page);
  await expect(row.getByRole("button")).toHaveText("Damaged copy…");
});

test("a missing list: after a new one, a copy, an exhibit with the old name and Free space leave the old work alone", async ({ page }) => {
  await keepRosettes(page);
  await letters(page);
  await putList(page, null);
  const before = await files(page);
  await refuses(page);
  await expect(button(page, "Download the damaged file")).toHaveCount(0);
  await shot(page, "missing");
  expect(await files(page)).toEqual(before);
  await newList(page);

  await createLocalArticle(page, "Letters");
  expect(page.url()).toContain("#/letters-2");
  await writeNote(page, "A note of the new exhibit");
  await toPage(page, "About");
  await backToLibrary(page);
  await page.goto("/studio/#/voynich-rosettes");
  await button(page, "Keep a copy").first().click();
  await expect(page).toHaveURL(/#\/voynich-rosettes-copy-2/, { timeout: 30_000 });
  await expect((await unusedRow(page)).getByRole("button")).toHaveText("Empty copy…");
  const { [LAST]: _, ...work } = before; // the question said that this goes
  expect(await files(page)).toMatchObject(work);
});

test("a list that was lost before this version: Free space keeps the pictures of the exhibit that has notes, and names it", async ({ page }) => {
  const list = JSON.parse(await letters(page));
  await putList(page, JSON.stringify({ ...list, exhibits: list.exhibits.filter((e: any) => e.slug !== "letters") }));
  const before = await files(page);
  await page.reload();
  const row = await unusedRow(page);
  await expect(row).toContainText("“letters” is not in your list of exhibits, but its notes are still stored.");
  await expect(row.getByRole("status")).toHaveText("None");
  expect(await files(page)).toMatchObject(before);
});

test("a library that is linked to a folder: neither the refused start nor the new list changes the folder, and it opens again from there", async ({ page }) => {
  await page.addInitScript((name) => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  }, FOLDER);
  const list = await letters(page);
  await page.keyboard.press("Control+s");
  await expect.poll(() => files(page, FOLDER).catch(() => ({})), { timeout: 30_000 }).toHaveProperty([".archie-mirror.json"]);
  await expect(page.locator(".safety-state[role=status]")).toContainText(FOLDER);
  const copy = await files(page, FOLDER);
  await putList(page, list.slice(0, list.length / 2));
  await refuses(page);
  await expect(page.getByText(`You also saved this library in the folder “${FOLDER}”.`)).toBeVisible();
  await shot(page, "folder");
  await button(page, "Start a new list…").click();
  await expect(page.getByText(`Archie stops saving to the folder “${FOLDER}”`)).toBeVisible();
  await shot(page, "folder-ask");
  await button(page, "Start a new list").click();
  await createLocalArticle(page, "After the loss");
  await toPage(page, "About");
  await backToLibrary(page);
  await page.waitForTimeout(3_000); // autosave would have written by now
  expect(await files(page, FOLDER)).toEqual(copy);

  const pictures = Object.entries(await files(page)).filter(([path]) => path.startsWith("exhibits/letters/"));
  await libraryMenu(page, "Recent libraries…");
  await page.locator(".recent", { hasText: FOLDER }).click();
  const question = page.getByRole("alertdialog").or(page.getByRole("dialog"));
  await question.getByRole("button", { name: /without saving|Replace/i }).first().click();
  await expect(page.getByText("Letters", { exact: true })).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(page.getByText("Letters", { exact: true })).toBeVisible({ timeout: 30_000 });
  expect(await files(page)).toMatchObject(Object.fromEntries(pictures)); // the browser's own old files stay too
});

test("a second tab over a damaged list says so and cannot start a new one; the first tab stores the list again", async ({ page, context }) => {
  const list = await letters(page);
  await putList(page, "");
  const before = await files(page);
  const other = await context.newPage();
  await other.goto("/studio/");
  await expect(refusal(other)).toBeVisible({ timeout: 30_000 });
  await expect(other.getByText("Archie is also open in another tab.")).toBeVisible();
  await expect(button(other, "Start a new list…")).toHaveCount(0);
  await shot(other, "read-only");
  expect(await files(page)).toEqual(before);

  await libraryMenu(page, "Library details…");
  await page.getByPlaceholder("Name this library").fill("Stored again");
  await expectStored(page, "Stored again");
  expect(JSON.parse(await read(page)).exhibits).toHaveLength(JSON.parse(list).exhibits.length);
  await button(other, "Reload").click();
  await expect(other.getByText("Letters", { exact: true })).toBeVisible({ timeout: 30_000 });
});

test("a person with only examples whose list is lost starts as at a first visit", async ({ page }) => {
  await serveRosettes(page);
  await page.goto("/studio/#/voynich-rosettes");
  await expect(button(page, "Keep a copy").first()).toBeVisible({ timeout: 30_000 });
  await page.goto("/studio/");
  await page.reload();
  await expect(page.getByRole("button", { name: /New exhibit/ })).toBeVisible({ timeout: 30_000 });
  for (const lost of ["", null]) {
    await putList(page, lost);
    await page.reload();
    await expect(page.getByRole("button", { name: /New exhibit/ })).toBeVisible({ timeout: 30_000 });
    expect(Object.keys(await files(page))).not.toContain(`${LIST}.corrupt`);
  }
});

test("when the screen with the ways on does not load, its text and Reload are there", async ({ page }) => {
  await letters(page);
  await putList(page, "");
  await page.route(/StartupFailure/, (route) => route.abort());
  await refuses(page);
  await expect(refusal(page)).toContainText("Do not clear the data of this site");
  await expect(button(page, "Reload")).toBeVisible();
  await expect(button(page, "Start a new list…")).toHaveCount(0);
});

/** The page makes the copy when it is idle after a start. */
async function startAgain(page: Page) {
  await page.reload();
  await expect.poll(() => read(page, LAST).catch(() => ""), { timeout: 20_000 }).toBe(await read(page));
}
async function addExhibit(page: Page, title: string) {
  await createLocalArticle(page, title);
  await toPage(page, "About");
  await backToLibrary(page);
}
const earlier = (page: Page) => button(page, "Open the earlier list…");

test("an emptied list: the last good one opens again, with the note and the pictures, and says what is missing", async ({ page }) => {
  const list = await letters(page);
  await startAgain(page);
  await addExhibit(page, "Made later");
  await putList(page, "");
  const before = await files(page);
  await refuses(page);
  await shot(page, "earlier");
  await earlier(page).dblclick(); // the second click must do nothing
  await expect(button(page, "Open this list")).toBeVisible();
  await button(page, "Cancel").click();
  await earlier(page).click();
  await expect(button(page, "Cancel")).toBeFocused();
  await expect(page.getByRole("heading", { name: /^Open your list of \d+ \w+ \d{4} at \d\d:\d\d\?$/ })).toBeVisible();
  await expect(page.getByText("It has 1 exhibit of yours, with 5 items: “Letters”.")).toBeVisible();
  await expect(page.getByText("Not in this list, but still stored: “made-later”.")).toBeVisible();
  await shot(page, "earlier-ask");
  await button(page, "Cancel").click();
  await expect(earlier(page)).toBeFocused();
  await button(page, "Start a new list…").click();
  await expect(page.getByText(/^Archie also has your list of .* deletes it when you start a new one/)).toBeVisible();
  await shot(page, "earlier-new");
  await button(page, "Cancel").click();
  expect(await files(page)).toEqual(before);

  await earlier(page).click();
  await button(page, "Open this list").click();
  await page.getByText("Letters", { exact: true }).click({ timeout: 30_000 });
  await page.locator("[data-plate-id]").first().click();
  await expect(page.getByText("My own words").first()).toBeVisible();
  expect(await read(page)).toBe(list);
  const { [LIST]: _, ...work } = before;
  expect(await files(page)).toMatchObject(work);
});

test("a deleted exhibit is not in the copy, also when the list is lost right after it", async ({ page }) => {
  await letters(page);
  await addExhibit(page, "Private");
  await startAgain(page);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^Private 5 items/i }).click();
  await page.getByRole("button", { name: "Delete 1…" }).click();
  await page.getByRole("button", { name: "Delete exhibit", exact: true }).click();
  await expect.poll(async () => JSON.stringify(await read(page))).not.toContain("Private");
  expect(await files(page)).not.toHaveProperty([LAST]);
  await putList(page, "");
  await refuses(page);
  await expect(earlier(page)).toHaveCount(0);
});

test("a list that a closing page left is offered when the stored one is lost", async ({ page }) => {
  await letters(page);
  await libraryMenu(page, "Library details…");
  await page.getByPlaceholder("Name this library").fill("Typed at the end");
  await page.evaluate(() => window.dispatchEvent(new Event("beforeunload")));
  const parked = await page.evaluate(() => localStorage.getItem("archie.parkedLibrary"));
  expect(parked).toContain("Typed at the end");
  await page.goto("/studio/boot-error.js"); // Studio's store, and none of its code
  await page.evaluate((p) => localStorage.setItem("archie.parkedLibrary", p!), parked);
  await putList(page, null);
  await page.goto("/studio/");
  await expect(refusal(page)).toBeVisible({ timeout: 30_000 });
  await earlier(page).click();
  await button(page, "Open this list").click();
  await expect(page.getByText("Letters", { exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Typed at the end").first()).toBeVisible();
});

test("the copy is in no saved file and no linked folder", async ({ page }) => {
  await page.addInitScript((name) => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    delete (window as any).showSaveFilePicker; // the zip is a download
  }, FOLDER);
  await letters(page);
  await startAgain(page);
  await page.keyboard.press("Control+s");
  await expect.poll(() => files(page, FOLDER).catch(() => ({})), { timeout: 30_000 }).toHaveProperty([".archie-mirror.json"]);
  expect(Object.keys(await files(page, FOLDER)).filter((path) => path.includes(".last"))).toEqual([]);
  await openExport(page);
  await page.locator('[data-export="zip"]').click();
  const coming = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save copy" }).click();
  expect((await readFile((await (await coming).path())!)).includes("library.json.last")).toBe(false);
});
