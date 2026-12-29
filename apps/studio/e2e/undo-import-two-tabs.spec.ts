// Undo import removes files for good, so it must never reach what another tab wrote. A tab gets the writer role only by
// a reload, and the offer does not outlive that; a tab without the role is refused.
import { expect, test, type Page } from "@playwright/test";
import { cpSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { chooseFolder } from "./from-computer.js";
import { expectStored } from "./stored-text.js";

test.setTimeout(90_000);

const takeOver = (page: Page) => page.getByRole("button", { name: "Take over editing" });
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const boxes = (page: Page) => page.locator("main > ul .card").filter({ hasText: "Box" });
/** Take the role. The page starts again for it. */
async function takesOver(page: Page): Promise<void> {
  await page.evaluate(() => { (window as any).__before = true; });
  await takeOver(page).click();
  await expect.poll(() => page.evaluate(() => (window as any).__before).catch(() => true), { timeout: 20_000 }).toBeUndefined();
  await expect(boxes(page)).toHaveCount(2);
  await expect(takeOver(page)).toHaveCount(0);
}

for (const offer of ["an import", "an import that a closed page stopped"] as const) {
  test(`Undo of ${offer} does not take a note that another tab wrote`, async ({ context }, info) => {
    const folder = info.outputPath("archive");
    for (const box of ["Box 1", "Box 2"]) {
      mkdirSync(join(folder, box), { recursive: true });
      cpSync(resolve(process.cwd(), "public/voynich/script.jpg"), join(folder, box, "leaf.jpg"));
    }
    const a = await context.newPage();
    await a.goto("/studio/");
    await a.evaluate(() => localStorage.setItem("archie.displayName.v1", "Tester")); // or the first note asks for a name
    await a.getByRole("button", { name: /New exhibit/ }).first().click();
    await chooseFolder(a, folder);
    await a.getByRole("button", { name: "Create 2 exhibits" }).click();
    await expect(a.getByText("Added 2 files to 2 exhibits.")).toBeVisible();
    if (offer !== "an import") {
      // Archie clears its list of the files to store just after it says that they are here.
      await expect.poll(() => a.evaluate(async () => (await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project")).getFileHandle("storing.json").then(() => true, () => false))).toBe(false);
      await a.evaluate(async () => { // what a page leaves that closes in the middle
        const library = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project");
        const w = await (await library.getFileHandle("storing.json", { create: true })).createWritable();
        await w.write(JSON.stringify([{ import: { total: 60, name: "archive", slugs: ["box-1", "box-2"] } }]));
        await w.close();
      });
      await a.reload();
      await expect(a.getByText("2 of 60 exhibits are here")).toBeVisible();
    }
    await expect(undo(a)).toBeVisible();

    const b = await context.newPage();
    await b.goto("/studio/");
    await expect(boxes(b)).toHaveCount(2);
    await takesOver(b);
    await expect(undo(b)).toHaveCount(0); // told once, in the tab that made it or heard of it first
    await boxes(b).filter({ hasText: "Box 1" }).click();
    await b.locator("main [data-plate-id]").first().click();
    await b.getByRole("button", { name: /Whole image/ }).click();
    await b.locator(".note-editor-region").getByRole("textbox").first().fill("Written in the other tab");
    await b.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
    await expectStored(b, "Written in the other tab");

    // The offer is still on the screen of the first tab, which may not write now.
    await undo(a).click();
    await expect(a.getByText(/This tab is read-only/).first()).toBeVisible();
    await takesOver(a);
    await expect(undo(a)).toHaveCount(0);
    await expectStored(a, "Written in the other tab");
    await boxes(a).filter({ hasText: "Box 1" }).click();
    await a.locator("main [data-plate-id]").first().click();
    await expect(a.getByText("Written in the other tab").first()).toBeVisible();
    await expect(a.locator(".canvas-plate").first()).toBeVisible();
  });
}
