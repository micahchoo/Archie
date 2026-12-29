// The tab crashes after an import stored a picture and before the library names it. Nothing shows that file, so nobody
// would ever remove it. The crash is real, as in typed-text-crash.spec.ts.
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { readStored } from "./stored-text.js";

test.setTimeout(60_000);
const media = (page: Page) => readStored(() => page.evaluate(async () => {
  const out: string[] = [];
  const walk = async (dir: any, at: string): Promise<void> => { for await (const e of dir.values()) if (e.kind === "directory") await walk(e, `${at}${e.name}/`); else if (/\/assets[^/]*\/$/.test(at)) out.push(e.name); };
  await walk(await navigator.storage.getDirectory(), "/");
  return out;
}));
const add = async (page: Page, file: string) => {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, file);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
};

test("a picture that was stored when the tab crashed, and that no item got, goes at the next start", async ({ page, context }) => {
  await page.goto("/studio/");
  await add(page, "public/voynich/herbal.jpg");
  await expect(page.getByRole("button", { name: /^1 herbal/i }).first()).toBeVisible();
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await page.evaluate(() => {
    const open = FileSystemFileHandle.prototype.createWritable;
    let isIn = false;
    FileSystemFileHandle.prototype.createWritable = function (this: FileSystemFileHandle, ...args) {
      if (/cosmological/.test(this.name)) isIn = true;
      return isIn && this.name.startsWith("library") ? new Promise(() => {}) : open.apply(this, args);
    };
  });
  await add(page, "public/voynich/cosmological.jpg");
  await expect.poll(async () => (await media(page)).filter((name) => name.includes("cosmological")).length).toBeGreaterThan(1);
  const gone = page.waitForEvent("crash");
  void page.goto("chrome://kill").catch(() => {});
  await gone;
  await page.close();

  const next = await context.newPage();
  await next.goto("/studio/");
  await expect(next.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await expect.poll(async () => (await media(next)).some((name) => name.includes("cosmological"))).toBe(false);
  expect((await media(next)).filter((name) => name.includes("herbal")).length).toBeGreaterThan(0);
});
