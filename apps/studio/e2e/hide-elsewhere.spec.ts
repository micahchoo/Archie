// What still shows a hidden item: the same picture in another exhibit, and an earlier website in the chosen folder.
import { expect, test, type Page } from "@playwright/test";
import { openExport } from "./exhibit-pages.js";
import { chooseFiles } from "./from-computer.js";
import { readStored, storedExhibits } from "./stored-text.js";
import { aLook } from "./a-look.js";

test.setTimeout(120_000);
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOT}/${name}-${width}.png` });
  }
};
async function exhibit(page: Page, title: string, files: string[]): Promise<void> {
  await page.goto("/studio/#/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, files);
  await page.getByRole("dialog").getByLabel(/title|name/i).first().fill(title);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect.poll(async () => (await storedExhibits(page)).find((e) => e.title === title)?.objects.length, { timeout: 20_000 }).toBe(files.length);
}
/** The hidden items, as "exhibit/label". */
const hidden = (page: Page) => readStored(() => page.evaluate(async () => {
  const store = await import("/studio/src/store.ts" as string);
  return (await store.loadLibraryMeta()).exhibits.flatMap((e: any) => e.objects.filter((o: any) => o.hidden).map((o: any) => `${e.slug}/${o.label}`)).sort();
}));
const hide = async (page: Page, slug: string, label: string) => {
  await page.goto(`/studio/#/${slug}`);
  await page.getByRole("group", { name: "Items — reading order" }).getByRole("button", { name: new RegExp(label) }).first().click();
  await page.getByLabel("This item and its notes").getByRole("checkbox", { name: "Hide from visitors" }).check();
};
const dialogOf = (page: Page) => page.getByRole("dialog");
/** Each site in the folder that the person chose, and the labels that are in it. */
const sites = (page: Page) => readStored(() => page.evaluate(async () => {
  const found: Record<string, boolean> = {}, root = await (await navigator.storage.getDirectory()).getDirectoryHandle("Documents", { create: true });
  // By its title: a website has no file name of it (ADR-0034), and the embed has the word "script" in its code.
  const holds = async (dir: any): Promise<boolean> => {
    for await (const [name, h] of dir.entries()) if (h.kind === "directory" ? await holds(h) : name === "manifest.json" && /"script"/.test(await (await h.getFile()).text())) return true;
    return false;
  };
  for await (const [name, h] of (root as any).entries()) if (h.kind === "directory") found[name] = await holds(h);
  return found;
}));

test("the same picture in another exhibit is named after the hide and before a publish, and can be hidden there too", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
  await exhibit(page, "Letters", ["public/voynich/article.png", "public/voynich/script.jpg"]);
  await exhibit(page, "Box one", ["public/voynich/script.jpg"]);
  await hide(page, "letters", "script");
  const line = page.getByText("“script” is also in “Box one”, and visitors see it there.").first();
  await expect(line).toBeVisible();
  await shot(page, "same-line");
  await openExport(page);
  await expect(dialogOf(page).locator("[data-to-know]")).toContainText("1 hidden item is not in the copies for visitors.");
  await expect(dialogOf(page).locator("[data-same-picture]")).toHaveCount(0); // the copy is of "Letters", without "Box one"
  await dialogOf(page).getByRole("radio", { name: /^The whole library/ }).check();
  await expect(dialogOf(page).locator("[data-same-picture]")).toContainText("“script” is also in “Box one”, and visitors see it there.");
  await shot(page, "same-export");
  await dialogOf(page).getByRole("button", { name: "Hide there too" }).click();
  await expect(dialogOf(page).locator("[data-same-picture]")).toHaveCount(0);
  await expect(dialogOf(page).locator("[data-to-know]")).toContainText("2 hidden items are not in the copies for visitors.");
  await expect.poll(() => hidden(page)).toEqual(["box-one/script", "letters/script"]);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect.poll(() => hidden(page)).toEqual(["letters/script"]);

  const box = page.getByLabel("This item and its notes").getByRole("checkbox", { name: "Hide from visitors" });
  await box.uncheck();
  await expect(line).toHaveCount(0);
  await aLook(page);
  await box.check();
  await page.getByRole("button", { name: "Hide there too" }).first().click();
  await expect.poll(() => hidden(page)).toEqual(["box-one/script", "letters/script"]);
  await expect(line).toHaveCount(0);
});

test("an earlier website in Documents that Archie does not know again is named before the new one is made", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("Documents", { create: true });
  });
  await page.goto("/studio/");
  await page.evaluate(async () => {
    const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("Documents", { create: true });
    const w = await (await dir.getFileHandle("tax.txt", { create: true })).createWritable(); await w.write("mine"); await w.close();
  });
  await exhibit(page, "Letters", ["public/voynich/article.png", "public/voynich/script.jpg"]);
  const dialog = dialogOf(page), done = dialog.getByRole("heading", { name: /Your site is in/ }), question = dialog.locator("[data-like-question]");
  const publish = async () => { await openExport(page); await dialog.locator('[data-export="folder-viewer"]').click(); };
  await publish();
  await expect(done).toBeVisible({ timeout: 30_000 });
  const [first] = Object.keys(await sites(page)) as [string];
  await dialog.getByRole("button", { name: "Done" }).click();
  await hide(page, "letters", "script");
  /** As an Archie before the mark wrote it, with the ids of a kept example: nothing proves whose it is. */
  await page.evaluate(async (name) => {
    const documents = await (await navigator.storage.getDirectory()).getDirectoryHandle("Documents"), site = await documents.getDirectoryHandle(name);
    const file = await site.getFileHandle("archie.json"), { library: _mark, ...rest } = JSON.parse(await (await file.getFile()).text());
    const w = await file.createWritable(); await w.write(JSON.stringify(rest)); await w.close();
    localStorage.removeItem("archie.libraryMark.v1");
  }, first);
  await page.route("**/folder-place.ts*", async (route) => {
    const r = await route.fetch();
    await route.fulfill({ response: r, body: (await r.text()).replace(/OF_ONE_LIBRARY\.test\(id\)/, "false") });
  });
  await page.reload();

  await publish();
  await expect(question).toContainText(`“${first}” has a website with items of this library. It still shows “script”, which you hid. Archie can't tell if it is yours.`);
  await shot(page, "like-question");
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(dialog.locator('[data-export="folder-viewer"]')).toBeVisible();
  expect(await sites(page)).toEqual({ [first]: true }); // nothing was made
  await dialog.locator('[data-export="folder-viewer"]').click();
  await question.getByRole("button", { name: "Make a new folder" }).click();
  await expect(done).toBeVisible({ timeout: 30_000 });
  await expect(dialog.locator("[data-like-site]")).toContainText("So it stays as it was. Put only the new folder online.");
  await shot(page, "like-done");
  expect(await sites(page)).toEqual({ [first]: true, [`${first} 2`]: false });
  await dialog.getByRole("button", { name: "Done" }).click();
  await publish(); // it has its own folder now, so there is no question, and the warning stays
  await expect(done).toBeVisible({ timeout: 30_000 });
  await expect(dialog.locator("[data-like-site]")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.evaluate(async (name) => (await (await navigator.storage.getDirectory()).getDirectoryHandle("Documents")).removeEntry(name, { recursive: true }), `${first} 2`);
  await publish();
  await question.getByRole("button", { name: `Replace “${first}”` }).click();
  await expect(done).toBeVisible({ timeout: 30_000 });
  await expect(dialog.locator("[data-like-site]")).toHaveCount(0);
  expect(await sites(page)).toEqual({ [first]: false });
});
