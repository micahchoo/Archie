// An import runs in the background, and ends when it ends. An author who opened an item by then stays on it: a
// new note goes on the item in view, so an import that changed the item put the note on another picture.
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { expectNoteSaved, persistedTargets } from "./persisted-targets.js";

const editor = (page: Page) => page.locator(".note-editor-region");
const itemInView = (page: Page) => page.getByRole("textbox", { name: "Object label" });

async function wholeImageNote(page: Page, text: string): Promise<void> {
  await page.getByRole("button", { name: /Whole image/ }).click();
  await editor(page).getByRole("textbox").first().fill(text);
  await editor(page).getByRole("button", { name: "Done" }).click();
}

test("an import that ends while an author has an item open does not move them to another one", async ({ page }) => {
  // The library with the images in it is written when the test says so. The items are on screen before that.
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester"); // or the first note asks for a name
    const released = new Promise<void>((resolve) => { (window as any).finishImport = resolve; });
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      const file = await createWritable.apply(this, args);
      if (this.name !== "library.json") return file;
      const { write, close } = file;
      let hasImages = false;
      file.write = (data) => { hasImages ||= String(data).includes('"article"'); return write.call(file, data); };
      file.close = async () => { if (hasImages) await released; return close.call(file); };
      return file;
    };
  });
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a media folder", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(resolve(process.cwd(), "public/voynich"));
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: /^1 article$/ }).click();
  await expect(itemInView(page)).toHaveValue("article");
  const item = new URL(page.url()).hash.split("/").at(-1);
  await wholeImageNote(page, "Before the import ended");

  await page.evaluate(() => (window as any).finishImport());
  await expect(page.getByText(/^Adding “/)).toHaveCount(0);
  await expectNoteSaved(page, "Before the import ended");
  await wholeImageNote(page, "After the import ended");
  await expectNoteSaved(page, "After the import ended");
  await expect(itemInView(page)).toHaveValue("article");
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  const targets = (await persistedTargets(page)).map((n) => String(n.target).split("/").at(-1));
  expect(targets).toEqual([item, item]);
});
