// The person has files of their own in the folder that Archie writes to: for a website, and for a linked library, which
// saves itself. None of them goes, and none is written over (ADR-0029).
import { expect, test, type Page } from "@playwright/test";
import { openExport } from "./exhibit-pages.js";
import { createLocalArticle } from "./local-article.js";

const put = (page: Page, folder: string, paths: string[]) => page.evaluate(async ([folder, paths]) => {
  for (const path of paths) {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
    const names = path.split("/"), leaf = names.pop()!;
    for (const name of names) dir = await dir.getDirectoryHandle(name, { create: true });
    const w = await (await dir.getFileHandle(leaf, { create: true })).createWritable();
    await w.write(`MINE ${path}`); await w.close();
  }
}, [folder, paths] as const);
/** The text of each file under `folder`, or its size when it is not the person's. */
const filesNow = (page: Page, folder: string) => page.evaluate(async (folder) => {
  const out: Record<string, string> = {};
  const walk = async (dir: any, at: string): Promise<void> => {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "directory") await walk(handle, `${at}${name}/`).catch((e: Error) => { if (e.name !== "NotFoundError") throw e; });
      else out[at + name] = await handle.getFile().then((f: File) => (f.size < 200 ? f.text() : String(f.size)), () => "");
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true }), "");
  return out;
}, folder);
/** Archie can replace a file between the moment that this finds it and the moment that it reads it: then look again. */
const files = async (page: Page, folder: string): ReturnType<typeof filesNow> => {
  for (let tries = 0; ; tries++) {
    try { return await filesNow(page, folder); } catch (e) { if (tries === 20 || !/NotReadableError|NotFoundError/.test(String(e))) throw e; }
    await page.waitForTimeout(50);
  }
};
const expectMine = async (page: Page, folder: string, paths: string[]) => {
  const now = await files(page, folder);
  expect(Object.fromEntries(paths.map((path) => [path, now[path]]))).toEqual(Object.fromEntries(paths.map((path) => [path, `MINE ${path}`])));
};
const choose = (page: Page, folder: string) => page.addInitScript((name) => {
  localStorage.setItem("archie.displayName.v1", "Tester");
  (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
}, folder);
const inEach = (slug: string) => ["assets/my-own.pdf", "assets-thumb/me.png", "canvas/plan.txt", "canvas/x/y.json", "annotations/notes.txt", "annotations/history/old.json", "annotations/readings/mine.json", "structure/plan.json", "assets-original/scan.tif", "scan_files/0/1_2.jpg", "page_files/a.jpg", "page_files/style.css"].map((path) => `${slug}/${path}`);

test("a website that is written again", async ({ page }) => {
  test.setTimeout(120_000);
  await choose(page, "site-out");
  const dialog = page.getByRole("dialog");
  /** `all`: from the page of an exhibit, Export stands on that one. */
  const writeSite = async ({ all = false } = {}) => {
    await openExport(page);
    if (all) await dialog.getByRole("radio", { name: /^The whole library/ }).check();
    await dialog.locator('[data-export="folder-viewer"]').click();
    await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 30_000 });
  };
  await page.goto("/studio/");
  await createLocalArticle(page, "Old mill");
  await writeSite();
  await expect(dialog.locator("[data-unproven]")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();
  // An older Archie made no list. All that is there, also each part of the reader, is known by the site's own data.
  await page.evaluate(async () => (await (await navigator.storage.getDirectory()).getDirectoryHandle("site-out")).removeEntry("archie-files.json"));
  await writeSite();
  await expect(dialog.locator("[data-unproven], [data-in-the-way], [data-changed], [data-left]")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Done" }).click();

  const mine = [...inEach("old-mill"), "letters/index.html", "letters/readings.json", "letters/assets/pic.jpg", "letters/annotations/notes.txt"];
  await put(page, "site-out", [...mine, "old-mill/index.html"]); // the last one is Archie's, and they changed it
  await page.goto("/studio/");
  await createLocalArticle(page, "Letters");
  await writeSite({ all: true });
  await expectMine(page, "site-out", mine);
  await expect(dialog.locator("[data-taken]")).toHaveText("“Letters” is not there, because the folder letters already has files that Archie did not make. Rename that folder, then make the site again.");
  await expect(dialog.locator("[data-unproven] .b-sub")).toHaveText("These files stay in the folder, because Archie can't tell if it made them: old-mill/annotations/history/old.json, old-mill/annotations/notes.txt, old-mill/annotations/readings/mine.json and 7 more. Delete what nobody should see before you put the site online.");
  await dialog.locator("[data-unproven] summary").click();
  await expect(dialog.locator("[data-unproven] li")).toHaveText(inEach("old-mill").filter((path) => !path.includes("page_files")).sort()); // that is no place of Archie's
  await expect(dialog.locator("[data-changed]")).toHaveText(/^You had changed old-mill\/index\.html\. Archie wrote it again/);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
  expect(Object.keys(await files(page, "site-out")).filter((path) => path.startsWith("letters/")).sort()).toEqual(mine.filter((path) => path.startsWith("letters/")).sort());
});

test("a linked library, which saves itself", async ({ page }) => {
  test.setTimeout(120_000);
  await choose(page, "linked");
  const has = (path: string) => expect.poll(async () => path in await files(page, "linked"), { timeout: 20_000 });
  await page.goto("/studio/");
  await createLocalArticle(page, "Old mill");
  await page.keyboard.press("Control+s");
  await has(".archie-mirror.json").toBe(true);
  const letters = ["letters/index.html", "letters/readings.json", "letters/assets/pic.jpg"], mine = [...inEach("old-mill"), ...letters];
  await put(page, "linked", mine);

  await put(page, "linked", [...mine, "index.html"]); // the last one is Archie's, and they changed it
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  await createLocalArticle(page, "Letters");
  await has("letters-2/manifest.json").toBe(true); // the person's folder has the first name
  await expectMine(page, "linked", mine);

  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  // It was written again, and they can read that until they close it.
  const told = page.getByText(/^In the folder “linked” you had changed index\.html\. Archie wrote it again/);
  await expect(told).toBeVisible();
  await page.locator(".elsewhere").getByRole("button", { name: "Dismiss" }).click();
  await expect(told).toHaveCount(0);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^Old mill 5 items/i }).click();
  await page.getByRole("button", { name: "Delete 1…" }).click();
  await page.getByRole("button", { name: "Delete exhibit", exact: true }).click();
  await has("old-mill/manifest.json").toBe(false);
  await expectMine(page, "linked", mine);
  expect(Object.keys(await files(page, "linked")).filter((path) => path.startsWith("old-mill/")).sort()).toEqual(inEach("old-mill").sort());
});

test("an exhibit gets another address: its old folder goes, but the person's own files stay in it and are named", async ({ page }) => {
  test.setTimeout(120_000);
  await choose(page, "linked");
  const has = (path: string) => expect.poll(async () => path in await files(page, "linked"), { timeout: 20_000 });
  await page.goto("/studio/");
  await createLocalArticle(page, "Old mill");
  await page.keyboard.press("Control+s");
  await has(".archie-mirror.json").toBe(true);
  await expect(page.getByText(/Saved · folder/)).toBeVisible({ timeout: 20_000 });
  const mine = ["old-mill/assets/my-own.pdf", "old-mill/plan.txt"];
  await put(page, "linked", mine);
  await page.goto("/studio/#/old-mill/about");
  const address = page.getByRole("textbox", { name: "Address" });
  await address.fill("mill");
  await address.press("Enter");
  await expect(page).toHaveURL(/#\/mill\/about$/);
  await has("mill/manifest.json").toBe(true);
  await has("old-mill/manifest.json").toBe(false);
  await expectMine(page, "linked", mine);
  expect(Object.keys(await files(page, "linked")).filter((path) => path.startsWith("old-mill/")).sort()).toEqual(mine);
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  await expect(page.getByText(/old-mill\/assets\/my-own\.pdf/).first()).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/folder-stays.png` });
});

test("the person makes the folder while the exhibit waits: it is not saved there, and Archie says what to do", async ({ page }) => {
  test.setTimeout(120_000);
  await choose(page, "linked");
  await page.goto("/studio/");
  await createLocalArticle(page, "Old mill");
  await put(page, "linked", ["old-mill/index.html"]);
  // The folder is Archie's own by its marker, and is linked, but the exhibit is not in it yet.
  await page.evaluate(async () => {
    const w = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("linked")).getFileHandle("archie.json", { create: true })).createWritable();
    await w.write('{"format":"archie-library","version":1}'); await w.close();
    const e = await (await (await (await navigator.storage.getDirectory()).getDirectoryHandle("linked")).getFileHandle("exhibits.json", { create: true })).createWritable();
    await e.write('{"exhibits":[]}'); await e.close();
  });
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/“Old mill” is not there, because the folder old-mill already has files that Archie did not make\. Rename that folder, then save again\./).first()).toBeVisible({ timeout: 20_000 });
  await expectMine(page, "linked", ["old-mill/index.html"]);
  if (process.env.SHOT2) await page.screenshot({ path: process.env.SHOT2 });
});

test("after a reload the first new exhibit does not take the name of the person's folder; while one is left out, a deleted one still goes", async ({ page }) => {
  test.setTimeout(120_000);
  await choose(page, "linked");
  const has = (path: string) => expect.poll(async () => path in await files(page, "linked"), { timeout: 20_000 });
  const toLibrary = () => page.getByRole("button", { name: /Exhibits/ }).first().click();
  await page.goto("/studio/");
  await createLocalArticle(page, "Old mill");
  await page.keyboard.press("Control+s");
  await has(".archie-mirror.json").toBe(true);
  await toLibrary();
  await expect(page.getByText(/Saved · folder/)).toBeVisible({ timeout: 20_000 });
  await put(page, "linked", ["plans/mine.txt"]);
  await page.reload();
  await createLocalArticle(page, "Plans");
  expect(page.url()).toContain("#/plans-2");
  await has("plans-2/manifest.json").toBe(true);
  await expect(page.getByText(/Saved · folder/)).toBeVisible({ timeout: 20_000 });

  // The person deletes Archie's folder and makes one of that name.
  await page.evaluate(async () => (await (await navigator.storage.getDirectory()).getDirectoryHandle("linked")).removeEntry("plans-2", { recursive: true }));
  await put(page, "linked", ["plans-2/index.html"]);
  await toLibrary();
  await createLocalArticle(page, "Third");
  await has("third/manifest.json").toBe(true);
  await toLibrary();
  await expect(page.getByText(/“Plans” is not there, because the folder plans-2/).first()).toBeVisible({ timeout: 20_000 });
  await page.reload(); // the start writes the folder, and the deletion comes during that write
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^Old mill 5 items/i }).click();
  await page.getByRole("button", { name: "Delete 1…" }).click();
  await page.getByRole("button", { name: "Delete exhibit", exact: true }).click();
  await has("old-mill/manifest.json").toBe(false);
  await expectMine(page, "linked", ["plans/mine.txt", "plans-2/index.html"]);
});
