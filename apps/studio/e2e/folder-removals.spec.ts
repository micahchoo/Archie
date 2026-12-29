// An exhibit deleted while the browser gives no access to the linked folder, and Studio restarted before it does.
// The permission, the reload and the click that gives access exist only in a browser. What must stay in the folder
// is in folder-removals.test.ts.
import { expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { readStored } from "./stored-text.js";

const FOLDER = "picked-folder";
test.setTimeout(90_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript((folder) => {
    const dirs = FileSystemDirectoryHandle.prototype as any;
    // `locked` = the browser gives access to the folder again only after a click.
    dirs.queryPermission = async () => (localStorage.getItem("test.locked") ? "prompt" : "granted");
    dirs.requestPermission = async () => {
      if (!navigator.userActivation.isActive) throw new DOMException("no user activation", "SecurityError");
      localStorage.removeItem("test.locked");
      return "granted";
    };
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
  }, FOLDER);
});

/** The files of one exhibit in the folder. */
const filesOf = (page: Page, slug: string): Promise<string[]> => readStored(() => page.evaluate(async ([folder, slug]) => {
  const out: string[] = [];
  const walk = async (dir: any, path: string) => {
    for await (const [name, handle] of dir.entries()) handle.kind === "directory" ? await walk(handle, `${path}${name}/`) : out.push(path + name);
  };
  const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder!);
  const exhibit = await root.getDirectoryHandle(slug!).catch((e: Error) => { if (e.name !== "NotFoundError") throw e; }); // only that it is gone is an answer
  if (exhibit) await walk(exhibit, "");
  return out;
}, [FOLDER, slug]));
const state = (page: Page) => page.locator(".safety-state").first();

for (const undone of [false, true]) {
  test(undone ? "a deletion taken back with Undo leaves the folder complete" : "a deleted exhibit leaves the folder when access is back", async ({ page }) => {
    await openLocalArticle(page);
    const slug = new URL(page.url()).hash.split("/")[1]!;
    await page.keyboard.press("Control+s");
    await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
    const before = (await filesOf(page, slug)).sort();
    expect(before.filter((f) => f.startsWith("assets/"))).toHaveLength(5);

    // The next day: no access before a click.
    await page.evaluate(() => localStorage.setItem("test.locked", "1"));
    await page.goto("/studio/");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.getByRole("button", { name: /^voynich 5 items/i }).click();
    await page.getByRole("button", { name: "Delete 1…" }).click();
    await expect(page.getByRole("alertdialog")).toContainText(`It also goes from your folder “${FOLDER}”.`); // as soon as it can be reached
    await page.getByRole("button", { name: "Delete exhibit", exact: true }).click();
    const undo = page.getByRole("button", { name: "Undo", exact: true });
    await expect(undo).toBeVisible();
    const card = page.locator(`[data-exhibit="${slug}"]`);
    if (undone) { await undo.click(); await expect(card).toHaveCount(1); }
    else await expect(card).toHaveCount(0);
    await expect(state(page)).not.toHaveText(/Saved · folder/);
    expect((await filesOf(page, slug)).sort()).toEqual(before);

    await page.reload();
    await expect(state(page)).toHaveText(/folder/, { timeout: 20_000 });
    await expect(card).toHaveCount(undone ? 1 : 0);
    await page.keyboard.press("Control+s");
    await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
    expect((await filesOf(page, slug)).sort()).toEqual(undone ? before : []);
  });
}
