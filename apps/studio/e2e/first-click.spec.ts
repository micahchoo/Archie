import { expect, test, type Page } from "@playwright/test";

// What a person does on the first screen counts. The start is held back at each thing it waits for, so no test
// here depends on how fast this machine is.

const release = (page: Page, what: "role" | "library" | "notes") => page.evaluate((what) => (window as any).release[what](), what);

test("a start that is not done takes no input, and shows only the stored library", async ({ page }) => {
  await page.goto("/studio/boot-error.js"); // Studio's origin and storage, none of its code
  await page.evaluate(async () => {
    const project = await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project", { create: true });
    const w = await (await project.getFileHandle("library.json", { create: true })).createWritable();
    await w.write('{"title":"My own library","exhibits":[{"id":"mine","slug":"mine","title":"Mine","objects":[]}]}');
    await w.close();
    localStorage.setItem("archie.parkedNotes.mine.none", "{}"); // the start then looks at the notes of this exhibit
  });
  await page.addInitScript(() => {
    const gates: Record<string, () => void> = ((window as any).release = {});
    const reached: string[] = ((window as any).reached = []);
    const held = (what: string) => {
      const open = new Promise<void>((resolve) => { gates[what] = resolve; });
      return () => { reached.push(what); return open; };
    };
    const role = held("role"), library = held("library"), notes = held("notes");
    const locks = (globalThis as any).LockManager.prototype;
    const { request } = locks;
    locks.request = async function (...args: unknown[]) { await role(); return request.apply(this, args); };
    const getFile = FileSystemFileHandle.prototype.getFile;
    FileSystemFileHandle.prototype.getFile = async function () {
      if (this.name === "library.json") await library();
      return getFile.call(this);
    };
    const getDirectory = FileSystemDirectoryHandle.prototype.getDirectoryHandle;
    FileSystemDirectoryHandle.prototype.getDirectoryHandle = async function (name, ...rest) {
      if (name === "annotations") await notes();
      return getDirectory.call(this, name, ...rest);
    };
  });
  await page.goto("/studio/");

  const nothingToUseAt = async (what: string) => {
    await expect.poll(() => page.evaluate(() => (window as any).reached)).toContain(what);
    await expect(page.getByText("Opening the library…")).toBeVisible();
    await expect(page.getByRole("button")).toHaveCount(0);
    await page.keyboard.press("?");
  };
  await nothingToUseAt("role"); // the tab does not know yet if it may write
  await release(page, "role");
  await nothingToUseAt("library"); // the library is being read
  await release(page, "library");
  await nothingToUseAt("notes"); // the stored library is in memory, and the first screen is not chosen yet
  await release(page, "notes");

  await expect(page.getByRole("heading", { name: "My own library" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: /Mine/ }).first().click();
  await expect(page.getByRole("heading", { level: 1, name: "Mine" })).toBeVisible();
  await expect(page).toHaveURL(/#\/mine$/);
});
