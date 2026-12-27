// Work that Studio lost at its two edges: an exhibit that the next start took for a bundled example, and
// library text typed, or an image imported, just before the page closed.
import { resolve } from "node:path";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { createLocalArticle, openLocalArticle } from "./local-article.js";
import { persistedTargets } from "./persisted-targets.js";
import { expectStored, readStored } from "./stored-text.js";

test.setTimeout(90_000);
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; // a save is then a file, which a test can read and open
    localStorage.setItem("archie.displayName.v1", "Tester"); // or the first note asks for a name
  });
});

/** The text of a stored file: of library.json, if no other is named. */
const stored = (page: Page, folder = "archie-demo-project", file = "library.json") => readStored(() => page.evaluate(async ([folder, file]) => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle(folder!);
  return (await (await dir.getFileHandle(file!)).getFile()).text();
}, [folder, file]));
const exhibits = (page: Page) => page.getByRole("button", { name: /Exhibits/ }).first();
const libraryDetails = (page: Page) => page.getByRole("button", { name: /^Details — .*Library/ });

test("an author's exhibit named like a bundled example keeps its notes and stays after a reload", async ({ page }, info) => {
  await openLocalArticle(page);
  await expectStored(page, "article");
  await page.keyboard.press("Control+s");
  const [saved] = await Promise.all([page.waitForEvent("download"), page.getByRole("dialog").getByRole("button", { name: "Save", exact: true }).click()]);
  const zip = info.outputPath("library.archie.zip");
  await saved.saveAs(zip);
  // An opened library holds no examples, so their names are free.
  page.on("dialog", (d) => void d.accept());
  await page.locator('input[type="file"][accept=".zip,application/zip"]').setInputFiles(zip);
  await expect(page.getByText("The Rosettes", { exact: true })).toHaveCount(0);

  await createLocalArticle(page, "Sampler");
  await expect(page).toHaveURL(/#\/sampler\//);
  await expect(page.getByText(/Explore freely|edits aren't kept/)).toHaveCount(0);
  await page.getByRole("button", { name: /Whole image/ }).click();
  const editor = page.locator(".note-editor-region");
  await editor.getByRole("textbox").first().fill("My own note");
  await editor.getByRole("button", { name: "Done" }).click();
  await expectStored(page, "My own note");

  await page.reload();
  await expect(page.getByRole("list", { name: "Notes on this object" })).toContainText("My own note");
  expect(await persistedTargets(page)).toHaveLength(1); // and none of the example's notes
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await exhibits(page).click();
  await page.getByRole("button", { name: /^\W*Examples/ }).click();
  await expect(page.getByText("Sampler", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Showroom Sampler", { exact: true })).toHaveCount(0);
  await expect(page.getByText("The Rosettes", { exact: true })).toBeVisible(); // the other examples are back
});

test("an image imported just before the page closes is there at the next start", async ({ page }) => {
  // While `holdImport` is set, the library that has the image in it is written and never finished.
  await page.addInitScript(() => {
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      const file = await createWritable.apply(this, args);
      if (this.name !== "library.json" || !(window as any).holdImport) return file;
      const { write, close } = file;
      let hasImage = false;
      file.write = (data) => { hasImage ||= String(data).includes('"article"'); return write.call(file, data); };
      file.close = async () => {
        if (!hasImage) return close.call(file);
        (window as any).writeIsHeld = true;
        await new Promise(() => {});
      };
      return file;
    };
  });
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a media folder", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(resolve(process.cwd(), "public/voynich"));
  await page.evaluate(() => { (window as any).holdImport = true; });
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  const image = page.getByRole("button", { name: /^1 article$/ });
  await expect(image).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as any).writeIsHeld)).toBe(true);
  expect(await stored(page), "the write was not held").not.toContain('"article"');

  await page.reload();
  await expect(image).toBeVisible();
  await expect.poll(() => stored(page)).toContain('"article"');
});

/** Stop the clock of every page in the context, so that no save that waits for a pause can start. */
async function stopClock(page: Page): Promise<void> {
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);
}
/** Close the page as a person does, and start Studio again in a new one. */
async function closeAndStart(page: Page, context: BrowserContext, hash = ""): Promise<Page> {
  await page.close({ runBeforeUnload: true });
  const next = await context.newPage();
  await next.goto(`/studio/${hash}`);
  await next.clock.resume();
  return next;
}

test("a library name and description typed just before the page closes are kept", async ({ page, context }) => {
  await page.goto("/studio/");
  await expectStored(page, '"exhibits"');
  await stopClock(page);
  await libraryDetails(page).click();
  await page.getByPlaceholder("Name this library").fill("Typed at the end");
  await page.getByPlaceholder("A short description of this library").pressSequentially("The last words");

  const next = await closeAndStart(page, context);
  await expect(next.getByRole("heading", { name: "Typed at the end" })).toBeVisible();
  await expectStored(next, "Typed at the end");
  await expectStored(next, "The last words");
});

test("section text still being typed when the page closes is kept, and the next edit does not undo it", async ({ page, context }) => {
  await openLocalArticle(page);
  await page.getByText("Narrative", { exact: true }).click().catch(() => {});
  await page.getByRole("button", { name: "Add a new section to this exhibit's narrative" }).or(page.locator('button[title^="Add a new section"]')).first().click();
  await expectStored(page, "Section 1");
  const hash = new URL(page.url()).hash;
  await stopClock(page);
  await page.getByRole("textbox", { name: "Section prose" }).pressSequentially("The last sentence"); // and the field keeps the focus

  const next = await closeAndStart(page, context, hash);
  await next.getByText("Narrative", { exact: true }).click().catch(() => {});
  await expect(next.getByRole("textbox", { name: "Section prose" })).toHaveValue("The last sentence");
  await next.getByRole("textbox", { name: "Section title" }).fill("A new title");
  await next.getByRole("textbox", { name: "Section title" }).press("Tab");
  await expectStored(next, "A new title");
  await expect(next.getByRole("textbox", { name: "Section prose" })).toHaveValue("The last sentence");
  await expectStored(next, "The last sentence");
});

test("library text typed just before another tab takes over is in that tab", async ({ page: a, context }) => {
  await a.goto("/studio/");
  await expectStored(a, '"exhibits"');
  const b = await context.newPage();
  await b.goto("/studio/");
  await stopClock(a);
  await libraryDetails(a).click();
  await a.getByPlaceholder("Name this library").fill("Last words in A");
  await a.evaluate(() => window.dispatchEvent(new Event("blur"))); // the person goes to the other window; Playwright keeps both focused
  await b.getByRole("button", { name: "Take over editing" }).click();
  await expect(b.getByRole("heading", { name: "Last words in A" })).toBeVisible();
  await expectStored(b, "Last words in A");
  await b.clock.resume();

  // What B writes from now on is newer. Nothing that A held may come back over it.
  await libraryDetails(b).or(b.getByRole("button", { name: /^Details —/ })).first().click();
  await b.getByPlaceholder("Name this library").fill("Newer in B");
  await expectStored(b, "Newer in B");
  await a.close({ runBeforeUnload: true });
  await b.reload();
  await expect(b.getByRole("heading", { name: "Newer in B" })).toBeVisible();
});

test("text typed just before the page closes also reaches the linked folder at the next start", async ({ page, context }) => {
  // The native picker cannot be driven. An OPFS directory is a real FileSystemDirectoryHandle.
  await context.addInitScript(() => {
    const proto = (globalThis as any).FileSystemDirectoryHandle.prototype;
    for (const name of ["queryPermission", "requestPermission"]) Object.defineProperty(proto, name, { configurable: true, value: async () => "granted" });
    (window as any).pickFolder = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true });
  });
  await page.addInitScript(() => { (window as any).showDirectoryPicker = (window as any).pickFolder; });
  await openLocalArticle(page);
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Saved · folder/).first()).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await exhibits(page).click();
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem("archie.activeBinding.v1")!).saved ?? false);
  await page.reload(); // leaving the exhibit stored it once more; a new page has no such save under way
  await expect(libraryDetails(page)).toBeVisible();
  await expect.poll(saved).toBe(true);
  await stopClock(page);
  await libraryDetails(page).click();
  await page.getByPlaceholder("Name this library").fill("For the folder too");
  expect(await saved()).toBe(false); // or the next start would leave the folder alone

  const next = await closeAndStart(page, context);
  for (const [folder, file] of [["archie-demo-project", "library.json"], ["picked-folder", "collection.json"]] as const) {
    await expect.poll(() => stored(next, folder, file), { message: file, timeout: 30_000 }).toContain("For the folder too");
  }
  await expect(next.getByText(/Saved · folder/).first()).toBeVisible();
});
