// A damaged file that an earlier save set aside: the person downloads it, removes it, and only then unused media are offered.
import { readFile } from "node:fs/promises";
import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { storedExhibits, readStored } from "./stored-text.js";
import { toPage } from "./exhibit-pages.js";

test.setTimeout(90_000);
const COPY = "library.json.corrupt";

/** Every file of the store with its size, and the text of the copies. */
const stored = (page: Page) => readStored(() => page.evaluate(async () => {
  const files: Record<string, number> = {}, copies: Record<string, string> = {};
  const walk = async (dir: any, at: string) => {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "directory") { await walk(handle, `${at}${name}/`); continue; }
      const file = await handle.getFile();
      files[at + name] = file.size;
      if (name.endsWith(".corrupt")) copies[at + name] = await file.text();
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project"), "");
  return { files, copies };
}));
const put = (page: Page, name: string, text: string) => page.evaluate(async ([n, t]) => {
  const w = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project")).getFileHandle(n!, { create: true })).createWritable();
  await w.write(t!);
  await w.close();
}, [name, text]);
async function row(page: Page) {
  await page.getByRole("button", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "About this app" }).click();
  return page.getByRole("dialog", { name: "About this app" }).locator(".row", { hasText: "Unused media" });
}
const question = (page: Page) => page.getByRole("alertdialog", { name: "Remove the damaged copy?" });
const removeButton = (page: Page) => question(page).getByRole("button", { name: "Remove the copy" });
async function download(page: Page) {
  const coming = page.waitForEvent("download");
  await question(page).getByRole("button", { name: "Download the copy" }).click();
  return coming;
}

/** A profile with four items, the files of a fifth, and a damaged copy that names them. Gives that text. */
async function oldProfile(page: Page): Promise<string> {
  await openLocalArticle(page);
  const before = await page.evaluate(async () => (await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project")).getFileHandle("library.json")).getFile()).text());
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator("[data-plate-id]").first().click();
  await page.keyboard.press("Delete");
  await expect(page.locator("[data-plate-id]")).toHaveCount(4);
  await expect.poll(async () => (await storedExhibits(page)).find((e) => e.title === "voynich")?.objects.length).toBe(4);
  await toPage(page, "About");
  const torn = `${before.slice(0, -20)}é`; // bytes that a wrong decoding would change
  await put(page, COPY, torn);
  await page.reload();
  await expect(page.getByRole("button", { name: "Help" })).toBeVisible();
  // The page keeps a copy of the list when it is idle after a start. It is no change that the test makes.
  await expect.poll(async () => { const { files } = await stored(page); return files["library.json.last"] === files["library.json"]; }, { timeout: 20_000 }).toBe(true);
  return torn;
}

test("a person downloads the damaged copy, removes it, and frees the picture that only it named", async ({ page }) => {
  const torn = await oldProfile(page);
  const before = await stored(page);
  expect(before.copies).toEqual({ [COPY]: torn });

  const about = await row(page);
  await expect(about).toContainText("it kept a damaged copy of that part");
  await expect(about.getByRole("button")).toHaveCount(1);
  await about.getByRole("button", { name: "Damaged copy…" }).dblclick(); // the second click must do nothing
  await expect(question(page)).toHaveAccessibleDescription(/only your download has what is in the copy\. Pictures and other media that only this copy names then count as unused/);
  await expect(question(page).getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(question(page).getByRole("button", { name: "Close" })).toHaveCount(1); // × in the head
  await expect(removeButton(page)).toHaveAttribute("aria-disabled", "true");
  await removeButton(page).click({ force: true });
  expect(await stored(page)).toEqual(before);

  const file = await download(page);
  expect(file.suggestedFilename()).toBe("archie-damaged-library.json");
  expect(await readFile((await file.path())!, "utf8")).toBe(torn);
  await expect(question(page)).toContainText("The download started.");
  expect(await stored(page)).toEqual(before);

  await removeButton(page).click();
  const done = page.getByRole("alertdialog", { name: "The damaged copy is removed" });
  await expect(done.getByRole("button", { name: "Close" })).toBeFocused();
  const { [COPY]: _, ...rest } = before.files;
  expect(await stored(page)).toEqual({ files: rest, copies: {} });
  await page.keyboard.press("Enter");

  await (await row(page)).getByRole("button", { name: /^Free [\d.]+ [KM]B…$/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: /^Remove/ }).click();
  await page.getByRole("alertdialog", { name: /^Removed / }).getByRole("button", { name: "Close" }).click();
  await expect((await row(page)).getByRole("status")).toHaveText("None");
  expect(Object.keys((await stored(page)).files).length).toBeLessThan(Object.keys(rest).length);

  await page.reload();
  expect((await storedExhibits(page)).find((e) => e.title === "voynich")?.objects).toHaveLength(4);
  await toPage(page, "Items");
  await expect.poll(() => page.locator("[data-plate-id] img").evaluateAll((all) => all.filter((i) => (i as HTMLImageElement).naturalWidth > 0).length)).toBe(4);
});

test("a copy that changed, a second tab and a failure leave the copy where it is", async ({ page, context }) => {
  await page.addInitScript(() => {
    const remove = FileSystemDirectoryHandle.prototype.removeEntry;
    FileSystemDirectoryHandle.prototype.removeEntry = async function (...args) {
      if ((window as any).stuck) throw new DOMException("stuck", "NoModificationAllowedError");
      return remove.apply(this, args);
    };
  });
  const torn = await oldProfile(page);
  await (await row(page)).getByRole("button", { name: "Damaged copy…" }).click();
  await download(page);

  await page.evaluate(() => { (window as any).stuck = true; });
  await removeButton(page).click();
  await expect(question(page)).toContainText("Nothing was removed. That did not work.");
  await page.evaluate(() => { (window as any).stuck = false; });

  const other = await context.newPage();
  await other.goto("/studio/");
  await expect(other.getByRole("button", { name: "Take over editing" })).toBeVisible();
  await removeButton(page).click();
  await expect(question(page)).toContainText("Nothing was removed. Archie is open in another tab");
  expect((await stored(page)).copies).toEqual({ [COPY]: torn });
  await other.close();

  await put(page, COPY, "{ another");
  await expect(async () => {
    await removeButton(page).click({ timeout: 1_000 });
    await expect(question(page)).toContainText("The copy changed after you opened this question.", { timeout: 1_000 });
  }).toPass();
  expect((await stored(page)).copies).toEqual({ [COPY]: "{ another" });
  await question(page).getByRole("button", { name: "Cancel" }).click();

  await (await row(page)).getByRole("button", { name: "Damaged copy…" }).click();
  await expect(removeButton(page)).toHaveAttribute("aria-disabled", "true"); // the new one was not downloaded
  expect(await readFile((await (await download(page)).path())!, "utf8")).toBe("{ another");
  await removeButton(page).click();
  await expect(page.getByRole("alertdialog", { name: "The damaged copy is removed" })).toBeVisible();
});

test("a reload in the first moment of a first visit leaves no copy", async ({ page }) => {
  await page.addInitScript(() => {
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      if (this.name === "library.json" && !sessionStorage.getItem("second")) await new Promise(() => {}); // the page is gone before this ends
      return createWritable.apply(this, args);
    };
  });
  await page.goto("/studio/");
  await expect.poll(async () => (await stored(page).catch(() => null))?.files["library.json"]).toBe(0);
  expect((await stored(page)).files).toEqual({ "library.json": 0 }); // nothing else is stored by then
  await page.evaluate(() => sessionStorage.setItem("second", "1"));
  await page.reload();
  await expect.poll(async () => (await stored(page)).files["library.json"]).toBeGreaterThan(0);
  expect((await stored(page)).copies).toEqual({});
  await expect((await row(page)).getByRole("status")).toHaveText("None");
});

test("a library.json that lost all its text: every picture stays until a person removes the empty copy", async ({ page }) => {
  await openLocalArticle(page);
  await toPage(page, "About");
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  const { "library.json": _, ...before } = (await stored(page)).files;
  expect(Object.keys(before).filter((path) => path.includes("/assets/"))).toHaveLength(5);
  await put(page, "library.json", "");
  await page.reload();
  await page.getByRole("button", { name: "Start a new list…" }).click(); // lost-list.spec.ts has the refused start
  await page.getByRole("button", { name: "Start a new list", exact: true }).click();
  await expect.poll(async () => (await stored(page)).copies).toEqual({ [COPY]: "" });
  await page.reload();
  await expect(page.getByRole("button", { name: "Help" })).toBeVisible();
  expect((await stored(page)).files).toMatchObject(before);

  const about = await row(page);
  await expect(about).toContainText("A part of your library was empty when Archie read it");
  await about.getByRole("button", { name: "Empty copy…" }).dblclick();
  const empty = page.getByRole("alertdialog", { name: "Remove the empty copy?" });
  await expect(empty).toHaveAccessibleDescription(/there is nothing to download.*Is a picture or an exhibit missing\? Then cancel\./);
  await expect(empty.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(empty.getByRole("button", { name: "Download the copy" })).toHaveCount(0);
  expect((await stored(page)).files).toMatchObject(before);
  await empty.getByRole("button", { name: "Remove the copy" }).click();
  await page.getByRole("alertdialog", { name: "The empty copy is removed" }).getByRole("button", { name: "Close" }).click();
  expect((await stored(page)).files).toMatchObject(before);
  expect((await stored(page)).copies).toEqual({});
  await expect((await row(page)).getByRole("button", { name: /^Free/ })).toBeVisible();
});
