// A computer opens a linked folder while the save of another one has not ended. It hears that before its own library is
// replaced. Every moment of the save is in folder-after-crash.test.ts; here is the way through the window. An OPFS
// directory stands in for the picked folder, because the native picker cannot be driven.
import { expect, test, type Page } from "@playwright/test";
import { libraryMenu, toPage } from "./exhibit-pages.js";
import { chooseFiles } from "./from-computer.js";
import { replaceQuestion } from "./replace-answer.js";
import { readStored } from "./stored-text.js";

test.setTimeout(120_000);
const state = (page: Page) => page.locator(".safety-state").first();
const manifests = (page: Page): Promise<string> => readStored(() => page.evaluate(async () => {
  let all = "";
  const walk = async (dir: any, at: string): Promise<void> => { for await (const e of dir.values()) e.kind === "directory" ? await walk(e, `${at}${e.name}/`) : /\.json$/.test(e.name) && (all += at + e.name + await (await e.getFile()).text()); };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("picked"), "");
  return all;
}));
async function newExhibit(page: Page, name: string): Promise<void> {
  const picture = Buffer.from(await page.evaluate(async () => [...new Uint8Array(await (await new OffscreenCanvas(40, 30).getContext("2d")!.canvas.convertToBlob()).arrayBuffer())]));
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: `${name}.png`, mimeType: "image/png", buffer: picture }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.getByRole("button", { name: `1 ${name}`, exact: true })).toBeVisible();
}

test("a folder whose save has not ended: the question comes first, and an open as it is links nothing", async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    const w = window as any, dirs = FileSystemDirectoryHandle.prototype as any, createWritable = FileSystemFileHandle.prototype.createWritable;
    dirs.queryPermission = dirs.requestPermission = async () => "granted";
    w.showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked", { create: true });
    FileSystemFileHandle.prototype.createWritable = async function (options) {
      const path = w.hold && await (await navigator.storage.getDirectory()).resolve(this);
      if (path && path[0] === "picked" && path.at(-1) === "exhibits.json") { w.held = true; await new Promise(() => {}); }
      return createWritable.call(this, options);
    };
  });
  await page.goto("/studio/");
  await newExhibit(page, "first");
  await page.keyboard.press("Control+s");
  await expect(state(page)).toHaveText(/Saved · folder/, { timeout: 60_000 });
  await toPage(page, "About");
  await page.evaluate(() => { (window as any).hold = true; });
  await page.getByRole("textbox", { name: "Title", exact: true }).fill("Typed before the stop");
  await expect.poll(() => page.evaluate(() => (window as any).held), { timeout: 30_000 }).toBe(true);

  // The other computer: nothing of the first one but the folder.
  await page.goto("/studio/favicon.svg");
  await page.evaluate(async () => {
    localStorage.clear();
    const root = await navigator.storage.getDirectory() as any;
    for await (const name of root.keys()) if (name !== "picked") await root.removeEntry(name, { recursive: true });
  });
  await page.goto("/studio/");
  await newExhibit(page, "second");
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  const before = await manifests(page), question = page.getByRole("alertdialog", { name: "“picked” may not be complete" });
  await libraryMenu(page, "Open a library folder…");
  await expect(question).toContainText("wait until it says “Saved”");
  await expect(question.getByRole("button", { name: "Do not open it now" })).toBeFocused();
  if (process.env.HALF_SHOT) await page.screenshot({ path: process.env.HALF_SHOT });
  await page.keyboard.press("Enter");
  await expect(question).toHaveCount(0);
  await expect(page.locator("button.card").filter({ hasText: "second" })).toBeVisible();

  await libraryMenu(page, "Open a library folder…");
  await question.getByRole("button", { name: "Open it as it is" }).click();
  await replaceQuestion(page).getByRole("button", { name: "Replace", exact: true }).click();
  await expect(page.getByText("Archie has not linked your library to that folder")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("button.card").filter({ hasText: "second" })).toHaveCount(0);
  await expect(state(page)).not.toHaveText(/folder/);
  if (process.env.HALF_SHOT) await page.screenshot({ path: process.env.HALF_SHOT.replace(".png", "-2.png") });
  expect(await manifests(page)).toBe(before);
});
