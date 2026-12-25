// Folder autosave must delete what the author deleted. The binding store's own tests spy on its writer,
// so only a drive through App's wiring shows whether the removals reach the disk.
import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";

const FOLDER = "picked-folder";

/** Every file path in the bound folder. */
async function folderFiles(page: Page): Promise<string[]> {
  return page.evaluate(async (name) => {
    const out: string[] = [];
    const walk = async (dir: any, prefix: string) => {
      for await (const [child, handle] of dir.entries()) {
        if (handle.kind === "directory") await walk(handle, `${prefix}${child}/`);
        else out.push(`${prefix}${child}`);
      }
    };
    const root = await navigator.storage.getDirectory();
    await walk(await root.getDirectoryHandle(name, { create: true }), "");
    return out.sort();
  }, FOLDER);
}

test.beforeEach(async ({ page }) => {
  // The native picker cannot be driven. An OPFS directory is a real FileSystemDirectoryHandle.
  await page.addInitScript((name) => {
    (window as any).showDirectoryPicker = async () =>
      (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  }, FOLDER);
});

test("autosave removes a deleted item's files, then a deleted exhibit's directory", async ({ page }) => {
  await openLocalArticle(page);
  const slug = new URL(page.url()).hash.split("/")[1]!;
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderFiles(page), { timeout: 20_000 }).toContain("archie.json");

  const before = await folderFiles(page);
  const assets = before.filter((p) => p.startsWith(`${slug}/assets/`));
  const canvases = new Set(before.filter((p) => p.startsWith(`${slug}/canvas/`)).map((p) => p.split("/")[2]));
  expect(assets).toHaveLength(5);
  expect(canvases.size).toBe(5);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^1 article$/ }).click();
  await page.getByRole("button", { name: "Remove 1" }).click();
  await page.getByRole("button", { name: /Confirm — remove 1 item/ }).click();
  await expect
    .poll(async () => (await folderFiles(page)).filter((p) => p.startsWith(`${slug}/assets/`)).length, { timeout: 15_000 })
    .toBe(4);
  const after = await folderFiles(page);
  expect(new Set(after.filter((p) => p.startsWith(`${slug}/canvas/`)).map((p) => p.split("/")[2])).size).toBe(4);

  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^voynich 4 media items/i }).click();
  await page.getByRole("button", { name: "Delete…" }).click();
  await page.getByRole("button", { name: /Delete 1 exhibit/ }).click();
  await expect
    .poll(async () => (await folderFiles(page)).filter((p) => p.startsWith(`${slug}/`)), { timeout: 15_000 })
    .toEqual([]);
  expect(await folderFiles(page)).toContain("archie.json");
});
