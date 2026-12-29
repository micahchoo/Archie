import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { persistedTargets } from "./persisted-targets.js";
import { readStored } from "./stored-text.js";

/** The sizes of the note pages in the open exhibit's history. `cutIndex` first leaves a 0-byte index.json there. */
const pageSizes = (page: Page, cutIndex = false) => readStored(() => page.evaluate(async (cutIndex) => {
  let dir: any = await navigator.storage.getDirectory();
  for (const part of ["archie-demo-project", "exhibits", location.hash.split("/")[1]!, "annotations", "history"]) dir = await dir.getDirectoryHandle(part);
  if (cutIndex) await (await (await dir.getFileHandle("index.json", { create: true })).createWritable()).close();
  const sizes: number[] = [];
  for await (const file of dir.values()) if (file.name !== "index.json") sizes.push((await file.getFile()).size);
  return sizes;
}, cutIndex));

test("an exhibit opens with every note after a reload cut its save short", async ({ page }) => {
  // The browser creates a file, and only then fills it. While `holdPages` is set, a note's page stops between the two.
  await page.addInitScript(() => {
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      if ((window as any).holdPages && /^[0-9A-Z]{26}\.json$/.test(this.name)) await new Promise(() => {});
      return createWritable.apply(this, args);
    };
  });
  await openLocalArticle(page);
  const notes = page.getByRole("list", { name: "Notes on this item" });
  const addNote = async (text: string) => {
    await page.getByRole("button", { name: /Whole image/ }).click();
    const editor = page.locator(".note-editor-region");
    await editor.getByRole("textbox").first().fill(text);
    await editor.getByRole("button", { name: "Done" }).click();
    await expect(notes).toContainText(text);
  };
  await addNote("Stored in full");
  await expect.poll(async () => JSON.stringify(await persistedTargets(page))).toContain("Stored in full");
  // An older version could also be cut short at its index. A library that has such a file must open.
  await pageSizes(page, true);

  await page.evaluate(() => { (window as any).holdPages = true; });
  await addNote("Cut short");
  await expect.poll(() => pageSizes(page)).toContain(0);
  await page.reload();

  await expect(notes).toContainText("Stored in full");
  await expect(notes).toContainText("Cut short");
});
