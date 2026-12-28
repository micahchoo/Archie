// Folder autosave must delete what the author deleted, and must not write again the images nobody changed.
// The unit tests join the binding store to its writer themselves, so only a drive through App's wiring
// shows whether the plan reaches the writer and the result comes back.
import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { toPage } from "./exhibit-pages.js";

const FOLDER = "picked-folder";

/** Every file in the bound folder, with the time it was last written. */
async function folderTimes(page: Page): Promise<Record<string, number>> {
  return page.evaluate(async (name) => {
    const out: Record<string, number> = {};
    const walk = async (dir: any, prefix: string) => {
      for await (const [child, handle] of dir.entries()) {
        // An autosave can delete a directory while this lists it. It then holds no files.
        if (handle.kind === "directory") await walk(handle, `${prefix}${child}/`).catch((e) => { if (e.name !== "NotFoundError") throw e; });
        else out[`${prefix}${child}`] = await handle.getFile().then((f: File) => f.lastModified, () => 0); // 0: replaced as we looked
      }
    };
    const root = await navigator.storage.getDirectory();
    await walk(await root.getDirectoryHandle(name, { create: true }), "");
    return out;
  }, FOLDER);
}
const folderFiles = async (page: Page): Promise<string[]> => Object.keys(await folderTimes(page)).sort();

/** The stamp is the last file every folder write leaves, so a new one means the write has ended. */
const STAMP = ".archie-mirror.json";
async function renameExhibit(page: Page, title: string): Promise<void> {
  const before = (await folderTimes(page))[STAMP]!;
  await page.getByPlaceholder("Name this exhibit").fill(title);
  await expect.poll(async () => (await folderTimes(page))[STAMP], { timeout: 20_000 }).toBeGreaterThan(before);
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
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderFiles(page), { timeout: 20_000 }).toContain("archie.json");

  const before = await folderFiles(page);
  const assets = before.filter((p) => p.startsWith(`${slug}/assets/`));
  const canvases = new Set(before.filter((p) => p.startsWith(`${slug}/canvas/`)).map((p) => p.split("/")[2]));
  expect(assets).toHaveLength(5);
  expect(canvases.size).toBe(5);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^1 article\b/ }).click();
  await page.getByRole("button", { name: "Remove 1" }).click();
  await expect
    .poll(async () => (await folderFiles(page)).filter((p) => p.startsWith(`${slug}/assets/`)).length, { timeout: 15_000 })
    .toBe(4);
  const after = await folderFiles(page);
  expect(new Set(after.filter((p) => p.startsWith(`${slug}/canvas/`)).map((p) => p.split("/")[2])).size).toBe(4);

  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /^voynich 4 items/i }).click();
  await page.getByRole("button", { name: "Delete 1…" }).click();
  await expect(page.getByRole("alertdialog").or(page.getByRole("dialog"))).toContainText(`It also goes from your folder “${FOLDER}”. To keep a copy, cancel and copy that folder first.`);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/delete.png` });
  await page.getByRole("button", { name: "Delete exhibit", exact: true }).click();
  await expect
    .poll(async () => (await folderFiles(page)).filter((p) => p.startsWith(`${slug}/`)), { timeout: 15_000 })
    .toEqual([]);
  expect(await folderFiles(page)).toContain("archie.json");
});

test("a new exhibit title reaches the folder without writing the images again, and a lost image comes back", async ({ page }) => {
  await openLocalArticle(page);
  const slug = new URL(page.url()).hash.split("/")[1]!;
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.keyboard.press("Control+s");
  await expect.poll(() => folderFiles(page), { timeout: 20_000 }).toContain(STAMP);
  const isImage = (path: string) => path.startsWith(`${slug}/assets`);
  const images = async () => Object.fromEntries(Object.entries(await folderTimes(page)).filter(([path]) => isImage(path)));

  await toPage(page, "About");
  const saved = await folderTimes(page);
  const savedImages = await images();
  expect(Object.keys(savedImages).length).toBeGreaterThanOrEqual(5);
  await renameExhibit(page, "Renamed once");
  expect(await images()).toEqual(savedImages);
  expect((await folderTimes(page))[`${slug}/manifest.json`]).toBeGreaterThan(saved[`${slug}/manifest.json`]!);

  // Another program deletes one image. One autosave notices, and the next repairs the folder.
  const lost = Object.keys(savedImages).find((path) => path.startsWith(`${slug}/assets/`))!;
  await page.evaluate(async ([name, path]) => {
    let dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(name!);
    const parts = path!.split("/");
    for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part);
    await dir.removeEntry(parts.at(-1)!);
  }, [FOLDER, lost]);
  expect(await folderFiles(page)).not.toContain(lost);
  await renameExhibit(page, "Renamed twice");
  await renameExhibit(page, "Renamed again");
  expect(await folderFiles(page)).toContain(lost);
});
