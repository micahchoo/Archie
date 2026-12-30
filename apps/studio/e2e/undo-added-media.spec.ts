// What one "Add media" brings is one step, however many files: a line with Undo, Ctrl+Z, and Ctrl+Shift+Z to have it again.
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles, chooseFolder } from "./from-computer.js";
import { openLocalArticle } from "./local-article.js";
import { readStored } from "./stored-text.js";

const PHOTOS = resolve(import.meta.dirname, "../public/voynich");
const FOLDER = "added-media-e2e";
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
});

const plates = (page: Page) => page.locator("[data-plate-id]");
const line = (page: Page, text: string | RegExp) => page.locator(".note, .import-note").getByText(text);
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const add = async (page: Page, choose: () => Promise<void>, name: RegExp | string = /^Add .*to exhibit/) => {
  await page.getByRole("button", { name: "Add media" }).first().click();
  await choose();
  await page.locator(".dialog").getByRole("button", { name }).click();
};
/** The overview of an exhibit with five pictures, after an older act. */
async function overview(page: Page) {
  await openLocalArticle(page);
  await page.getByRole("textbox", { name: "Description" }).fill("The old act");
  await page.getByRole("textbox", { name: "Description" }).blur();
  await page.getByRole("link", { name: /^Items/ }).click();
  await expect(plates(page)).toHaveCount(5);
}
const storedCount = (page: Page) => readStored(() => page.evaluate(async () => {
  const { exhibits } = await (await import("/studio/src/store.ts" as string)).loadLibraryMeta();
  return exhibits.find((e: any) => !e.seedVersion).objects.length as number;
}));
const oldAct = async (page: Page) => {
  await plates(page).first().click();
  await expect(page.getByRole("textbox", { name: "Description" })).toHaveValue("The old act");
};

test("a folder that was added goes with one Undo, comes again, and leaves the linked folder as it was", async ({ page }) => {
  await page.addInitScript((name) => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  }, FOLDER);
  const files = () => readStored(() => page.evaluate(async (name) => {
    const out: string[] = [];
    const walk = async (dir: any, at: string) => { for await (const [child, h] of dir.entries()) { if (h.kind === "directory") await walk(h, `${at}${child}/`); else out.push(`${at}${child}`); } };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }), "");
    return out.filter((p) => /\/(assets[^/]*|canvas)\//.test(p)).sort();
  }, FOLDER));
  const masters = async () => (await files()).filter((p) => p.includes("/assets/")).length;
  await overview(page);
  await page.keyboard.press("Control+s");
  await expect.poll(masters, { timeout: 20_000 }).toBe(5);
  await add(page, () => chooseFolder(page, PHOTOS));
  await expect(plates(page)).toHaveCount(10);
  await expect(line(page, /^Added 5 files to/)).toBeVisible();
  await expect(undo(page)).toHaveCount(1); // one line says it, not two
  await expect.poll(async () => (await files()).filter((p) => p.endsWith("/annotations.json")).length, { timeout: 20_000 }).toBe(10); // a save writes these last
  await expect.poll(masters).toBe(10);
  const all = await files();

  await undo(page).click();
  await expect(plates(page)).toHaveCount(5);
  await expect(line(page, /^Added 5/)).toHaveCount(0);
  await expect.poll(() => storedCount(page)).toBe(5);
  await expect.poll(masters, { timeout: 20_000 }).toBe(5);

  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(plates(page)).toHaveCount(10);
  await expect.poll(() => storedCount(page)).toBe(10);
  await expect.poll(files, { timeout: 20_000 }).toEqual(all);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(line(page, "Undone: Added 5 items.")).toBeVisible();
  await expect(plates(page)).toHaveCount(5);
  await oldAct(page);
});

const MANIFEST = "https://iiif.example.org/letters/manifest.json";
const ways: Record<string, { many: number; said: RegExp; act: (page: Page) => Promise<void> }> = {
  "one file": { many: 1, said: /^Added 1 file to/, act: (page) => add(page, () => chooseFiles(page, ["public/voynich/herbal.jpg"])) },
  "a link": { many: 1, said: /^Added “/, act: async (page) => {
    await page.route("https://example.test/**", (route) => route.fulfill({ path: "public/voynich/herbal.jpg", headers: { "access-control-allow-origin": "*" } }));
    await add(page, async () => { await page.getByText("From a link", { exact: true }).click(); await page.locator("#linkUrl").fill("https://example.test/flower.png"); });
  } },
  "a manifest": { many: 3, said: /^Added 3 items to/, act: async (page) => {
    const canvas = (n: number) => ({ id: `${MANIFEST}/c${n}`, type: "Canvas", label: { en: [`Page ${n}`] }, height: 100, width: 100, items: [{ id: `${MANIFEST}/p${n}`, type: "AnnotationPage", items: [{ id: `${MANIFEST}/a${n}`, type: "Annotation", motivation: "painting", target: `${MANIFEST}/c${n}`, body: { id: `https://iiif.example.org/${n}.jpg`, type: "Image", format: "image/jpeg", height: 100, width: 100 } }] }] });
    await page.route("https://iiif.example.org/**", (route) => route.request().url() === MANIFEST
      ? route.fulfill({ headers: { "access-control-allow-origin": "*" }, json: { "@context": "http://iiif.io/api/presentation/3/context.json", id: MANIFEST, type: "Manifest", label: { en: ["Letters"] }, items: [1, 2, 3].map(canvas) } })
      : route.fulfill({ path: "public/voynich/herbal.jpg", headers: { "access-control-allow-origin": "*" } }));
    await add(page, async () => { await page.getByText("From a IIIF link", { exact: true }).click(); await page.getByLabel("IIIF link").fill(MANIFEST); });
  } },
};
for (const [way, { many, said, act }] of Object.entries(ways)) {
  test(`${way} that was added is what Ctrl+Z takes back, and not the act before it`, async ({ page }) => {
    await overview(page);
    await act(page);
    await expect(plates(page)).toHaveCount(5 + many);
    await expect(line(page, said)).toBeVisible();
    await expect(undo(page)).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+z");
    await expect(plates(page)).toHaveCount(5);
    await expect(line(page, /^Added/)).toHaveCount(0);
    await expect.poll(() => storedCount(page)).toBe(5);
    await oldAct(page);
  });
}

/** The import waits before it stores the pictures of these names, until `goOn` is called for each. */
async function holdAt(page: Page, names: string[]) {
  await page.addInitScript((names) => {
    const w = window as any, free: Record<string, () => void> = {};
    const freed = new Map(names.map((n) => [n, new Promise<void>((resolve) => { free[n] = resolve; })]));
    w.goOn = (n: string) => free[n]!();
    const createWritable = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...args) {
      const name = names.find((n) => this.name.includes(n));
      if (w.hold && name) { w.waits = name; await freed.get(name); }
      return createWritable.apply(this, args);
    };
  }, names);
}
for (const listed of [0, 3]) {
  test(`Undo in the middle of an import, with ${listed} pictures listed, stops it, and nothing more comes`, async ({ page }) => {
    await holdAt(page, ["cosmological", "script"]);
    await overview(page);
    await page.evaluate(() => { (window as any).hold = true; });
    const waitsAt = (name: string) => expect.poll(() => page.evaluate(() => (window as any).waits), { timeout: 20_000 }).toBe(name);
    await add(page, () => chooseFolder(page, PHOTOS));
    await waitsAt("cosmological");
    if (listed) {
      await page.waitForTimeout(2_100); // an import lists what it has after two seconds
      await page.evaluate(() => (window as any).goOn("cosmological"));
      await waitsAt("script");
      await expect(plates(page)).toHaveCount(5 + listed);
    }
    await page.keyboard.press("ControlOrMeta+z");
    await expect(line(page, listed ? "Undone: Added 3 items." : "Undone: Adding media.")).toBeVisible();
    await expect(plates(page)).toHaveCount(5);
    await page.evaluate(() => { for (const n of ["cosmological", "script"]) (window as any).goOn(n); });
    await expect(page.locator(".ingest-bar")).toHaveCount(0);
    await expect(plates(page)).toHaveCount(5);
    await expect.poll(() => storedCount(page)).toBe(5);
    await expect(line(page, /couldn't be added|^Added/)).toHaveCount(0);
    if (listed) { // what had come can come again
      await page.keyboard.press("ControlOrMeta+Shift+z");
      await expect(plates(page)).toHaveCount(5 + listed);
      await page.keyboard.press("ControlOrMeta+z");
      await expect(plates(page)).toHaveCount(5);
    }
    await oldAct(page);
  });
}

test("a note on a new picture goes with one step and the picture with the next, and both come again", async ({ page }) => {
  await overview(page);
  await add(page, () => chooseFiles(page, ["public/voynich/herbal.jpg"]));
  await expect(plates(page)).toHaveCount(6);
  await plates(page).last().click();
  await page.getByRole("button", { name: /Whole image/ }).click();
  const comment = page.locator(".note-editor-region").getByRole("textbox").first();
  await comment.fill("On the new one");
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
  const rail = page.getByRole("navigation", { name: "All items" }).locator("[data-obj-id]"), notes = page.getByRole("list", { name: "Notes on this item" }).locator(".note-opt");
  await expect(notes).toHaveCount(1);
  await page.locator("body").press("ControlOrMeta+z"); // the words
  await page.locator("body").press("ControlOrMeta+z"); // the note
  await expect(notes).toHaveCount(0);
  await expect(rail).toHaveCount(6);
  await page.locator("body").press("ControlOrMeta+z");
  await expect(rail).toHaveCount(5);
  for (let n = 0; n < 3; n++) await page.locator("body").press("ControlOrMeta+Shift+z");
  await expect(rail).toHaveCount(6);
  await rail.last().click();
  await expect(notes).toHaveCount(1);
  await expect(comment).toHaveValue("On the new one"); // the note is open again
});
