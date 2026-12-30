import { copyFileSync } from "node:fs";
import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { readStored } from "./stored-text.js";

// Only the editor shows a full-size image. These tests count the reads of full-size files in the
// browser's private storage, because the $effect that starts them does not run under vitest.

declare global {
  interface Window {
    masters: { lookups: string[]; reads: string[]; thumbReads: string[]; roundTrip(): Promise<void> };
  }
}

/** Record every full-size file looked up by name and every one opened, plus the thumbnails opened. */
function countMasterReads() {
  const at = new WeakMap<object, string>();
  const where = (h: object) => at.get(h) ?? "";
  const dir = FileSystemDirectoryHandle.prototype;
  const { getDirectoryHandle, getFileHandle } = dir;
  const { getFile } = FileSystemFileHandle.prototype;
  const isMaster = (path: string) => /\/assets\/[^.][^/]*$/.test(path);
  const log: Window["masters"] = {
    lookups: [], reads: [], thumbReads: [],
    // Uncounted. It goes as deep as an image read goes, so a read the app had already started is counted by then.
    async roundTrip() {
      const walk = async (d: FileSystemDirectoryHandle): Promise<void> => {
        for await (const h of (d as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
          // The app can remove a file of its own between its name and its content: that one has no read to wait for.
          await (h.kind === "directory" ? walk(h as FileSystemDirectoryHandle) : getFile.call(h as FileSystemFileHandle)).catch((e: DOMException) => { if (e.name !== "NotFoundError") throw e; });
        }
      };
      await walk(await navigator.storage.getDirectory());
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    },
  };
  window.masters = log;
  dir.getDirectoryHandle = async function (name, options) {
    const h = await getDirectoryHandle.call(this, name, options);
    at.set(h, `${where(this)}/${name}`);
    return h;
  };
  dir.getFileHandle = async function (name, options) {
    const path = `${where(this)}/${name}`;
    if (isMaster(path)) log.lookups.push(name);
    const h = await getFileHandle.call(this, name, options);
    at.set(h, path);
    return h;
  };
  FileSystemFileHandle.prototype.getFile = function () {
    const path = where(this);
    if (isMaster(path)) log.reads.push(path);
    if (/\/assets-thumb\/[^.][^/]*$/.test(path)) log.thumbReads.push(path);
    return getFile.call(this);
  };
}

const plates = (page: Page) => page.getByRole("group", { name: "Items — reading order" }).locator("[data-plate-id]");
const card = (page: Page) => page.locator("button.card").filter({ hasText: "archie-masters" });
const toOverview = (page: Page) => page.getByRole("link", { name: /^Items/ });
const toLibrary = (page: Page) => page.getByRole("button", { name: "Exhibits", exact: true });
const loading = (page: Page) => page.locator(".canvas-plate .no-canvas");
const count = (page: Page, what: "lookups" | "reads" | "thumbReads") => page.evaluate((k) => window.masters[k].length, what);
const roundTrips = (page: Page) => page.evaluate(async () => { for (let i = 0; i < 3; i++) await window.masters.roundTrip(); });
const forget = (page: Page) => page.evaluate(() => { const m = window.masters; m.lookups.length = m.reads.length = m.thumbReads.length = 0; });

/** The overview is up, every plate has painted, and no read is left in flight. */
async function overviewSettled(page: Page) {
  await expect(plates(page)).toHaveCount(3);
  await expect.poll(() => plates(page).locator("img").evaluateAll((all) =>
    all.filter((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0).length)).toBe(3);
  await roundTrips(page);
}
async function librarySettled(page: Page) {
  await expect(card(page)).toBeVisible();
  await roundTrips(page);
}

/** Import three images that are all large enough to get a thumbnail, then start again at the library. */
async function libraryWithThreeImages(page: Page) {
  const dir = outputFolder("archie-masters");
  for (const f of ["article.png", "balneological.jpg", "herbal.jpg"]) copyFileSync(resolve(process.cwd(), "public/voynich", f), `${dir}/${f}`);
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(plates(page)).toHaveCount(3, { timeout: 15_000 });
  await overviewSettled(page);
  await toLibrary(page).click();
  await librarySettled(page);
  await page.reload();
  await librarySettled(page);
  await forget(page);
}

/** Take the first image's full-size file away, or put it back. */
const setFirstMaster = (page: Page, present: boolean) => readStored(() => page.evaluate(async (present) => {
  type Dir = FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> };
  const kept = window as unknown as { kept?: File };
  const visit = async (d: Dir, name: string): Promise<boolean> => {
    for await (const [n, h] of d.entries()) {
      if (h.kind === "directory" && await visit(h as Dir, n)) return true;
    }
    if (name !== "assets") return false;
    if (present) {
      const w = await (await d.getFileHandle(kept.kept!.name, { create: true })).createWritable();
      await w.write(kept.kept!); await w.close();
      return true;
    }
    for await (const [n, h] of d.entries()) {
      if (!n.endsWith(".png")) continue;
      const f = await (h as FileSystemFileHandle).getFile();
      kept.kept = new File([await f.arrayBuffer()], n);
      await d.removeEntry(n);
      return true;
    }
    return false;
  };
  if (!await visit(await navigator.storage.getDirectory() as Dir, "")) throw new Error("no full-size file found");
}, present));

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  await page.addInitScript(countMasterReads);
  await libraryWithThreeImages(page);
});

test("only opening an image reads its full-size file", async ({ page }) => {
  await card(page).click();
  await overviewSettled(page);
  expect.soft(await count(page, "thumbReads"), "every image must have a thumbnail, or the grid reads full-size files").toBe(3);
  expect.soft(await count(page, "reads"), "opening the overview").toBe(0);

  await plates(page).first().click();
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  await roundTrips(page);
  const firstImage = page.url();
  expect.soft(await count(page, "reads"), "opening the first image").toBe(1);

  await forget(page);
  await page.getByRole("navigation", { name: "All items" }).getByRole("button", { name: /balneological/ }).click();
  await expect(page).not.toHaveURL(firstImage);
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  await roundTrips(page);
  expect.soft(await count(page, "reads"), "switching to another image").toBe(1);

  await forget(page);
  await toOverview(page).click();
  await overviewSettled(page);
  await toLibrary(page).click();
  await librarySettled(page);
  expect.soft(await count(page, "reads"), "returning to the library").toBe(0);
});

test("a missing full-size file is looked up once, and shows again after its return", async ({ page }) => {
  await setFirstMaster(page, false);
  await forget(page);
  await card(page).click();
  await overviewSettled(page);
  expect.soft(await count(page, "lookups"), "in the overview").toBe(0);

  await plates(page).first().click();
  await expect(page.locator(".canvas-plate").first()).toBeVisible();
  await expect(loading(page)).toHaveCount(0);
  await roundTrips(page);
  expect.soft(await count(page, "lookups"), "in the editor").toBe(1);

  await setFirstMaster(page, true);
  await toOverview(page).click();
  await toLibrary(page).click();
  await librarySettled(page);
  await card(page).click();
  await overviewSettled(page);
  await forget(page);
  await plates(page).first().click();
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  await roundTrips(page);
  expect.soft(await count(page, "reads"), "after the file came back").toBe(1);
});

/** A second exhibit with two images. Returns the addresses of both exhibits, and of an item in each. */
async function anotherExhibit(page: Page) {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  const dir = outputFolder("archie-others");
  for (const f of ["article.png", "herbal.jpg"]) copyFileSync(resolve(process.cwd(), "public/voynich", f), `${dir}/other-${f}`);
  await chooseFolder(page, dir);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(plates(page)).toHaveCount(2, { timeout: 15_000 });
  const exhibit = new URL(page.url()).hash;
  await plates(page).nth(1).click();
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  const item = new URL(page.url()).hash;
  await roundTrips(page);
  await toOverview(page).click();
  await toLibrary(page).click();
  await card(page).click();
  await overviewSettled(page);
  await plates(page).first().click();
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  await roundTrips(page);
  await forget(page);
  return { exhibit, item };
}
/** What the page of an item says from now on, at each change: the exhibit, and whether it says that there are no notes. */
const watchItems = (page: Page) => page.evaluate(() => {
  const seen = new Set<string>();
  Object.assign(window, { seen });
  new MutationObserver(() => {
    if (!document.querySelector(".canvas-plate")) return;
    const text = document.body.textContent ?? "";
    seen.add(`${["archie-masters", "archie-others"].filter((title) => text.includes(title)).join()}${text.includes("No notes yet") ? ": No notes yet" : ""}`);
  }).observe(document.body, { subtree: true, childList: true, characterData: true });
});
const seen = (page: Page) => page.evaluate(() => [...(window as never as { seen: Set<string> }).seen]);
const goTo = (page: Page, hash: string) => page.evaluate((hash) => { location.hash = hash; }, hash);

test("an address leads from an item to another exhibit, and shows no item of it first", async ({ page }) => {
  const { exhibit } = await anotherExhibit(page);
  await watchItems(page);
  await goTo(page, exhibit);
  await expect(plates(page)).toHaveCount(2);
  await roundTrips(page);
  expect.soft((await seen(page)).filter((what) => what.includes("archie-others"))).toEqual([]);
  expect(await count(page, "reads")).toBe(0);
});

test("an address leads from an item to an item of another exhibit and reads only that one, and so does Back", async ({ page }) => {
  const { item } = await anotherExhibit(page), first = page.url();
  await goTo(page, item);
  await expect(page.getByRole("navigation", { name: "All items" }).getByRole("button", { name: /other-herbal/ })).toBeVisible();
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  await roundTrips(page);
  expect(await page.evaluate(() => window.masters.reads.map((path) => path.split("/").pop()))).toEqual([expect.stringContaining("other-herbal")]);
  await forget(page);
  await page.goBack();
  await expect(page).toHaveURL(first);
  await expect(page.getByRole("navigation", { name: "All items" }).getByRole("button", { name: /balneological/ })).toBeVisible();
  await expect(page.locator(".canvas-plate canvas").first()).toBeVisible();
  await roundTrips(page);
  expect(await count(page, "reads")).toBe(1);
});
