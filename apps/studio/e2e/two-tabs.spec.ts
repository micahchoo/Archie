// Studio open in several tabs over one library. One tab writes. A tab gets that role only by a reload, so
// that its first save cannot put an old copy over the other tab's work.
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { persistedTargets } from "./persisted-targets.js";
import { expectStored } from "./stored-text.js";
import { libraryButton, libraryMenu, openExport } from "./exhibit-pages.js";

test.setTimeout(90_000);

const takeOver = (page: Page) => page.getByRole("button", { name: "Take over editing" });
const wholeImage = (page: Page) => page.getByRole("button", { name: /Whole image/ });
const noteText = (page: Page) => page.locator(".note-editor-region").getByRole("textbox").first();

/** Tab A with one image open for editing, and tab B on the same image, read-only. */
async function twoTabs(context: BrowserContext): Promise<{ a: Page; b: Page }> {
  const a = await context.newPage();
  await a.goto("/studio/");
  await a.evaluate(() => localStorage.setItem("archie.displayName.v1", "Tester")); // or the first note asks for a name
  await openLocalArticle(a);
  await expectStored(a, "article");
  const b = await context.newPage();
  // A cold dev server can drop a page while it bundles a module that it has just met, so load again then.
  await expect(async () => {
    await b.goto(a.url());
    await expect(takeOver(b)).toBeVisible({ timeout: 8_000 });
  }).toPass({ timeout: 40_000 });
  await expect(wholeImage(b)).toBeVisible();
  return { a, b };
}

async function writeNote(page: Page, text: string): Promise<void> {
  await wholeImage(page).click();
  await noteText(page).fill(text);
  await page.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
}
const notes = async (page: Page) => (await persistedTargets(page)).map((n) => [n.body].flat()[0].value as string).sort();

/** Run `act`, wait until it has made `page` start again, and until the new page may write, or is read-only. */
async function restarts(page: Page, act: () => Promise<unknown>, writes = true): Promise<void> {
  await page.evaluate(() => { (window as any).__before = true; });
  await act();
  await expect.poll(() => page.evaluate(() => (window as any).__before).catch(() => true), { timeout: 20_000 }).toBeUndefined();
  await expect(wholeImage(page)).toBeVisible({ timeout: 20_000 });
  await expect(takeOver(page)).toHaveCount(writes ? 0 : 1);
}

async function editLibrary(page: Page, field: string | RegExp, text: string): Promise<void> {
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  await libraryMenu(page, "Library details…");
  await page.getByRole("textbox", { name: field }).first().fill(text);
  await expectStored(page, text);
}

for (const how of ["the other tab takes over", "the writing tab closes"] as const) {
  test(`both tabs' work is kept when ${how}`, async ({ context }) => {
    const { a, b } = await twoTabs(context);
    await writeNote(a, "note from A");
    await expectStored(a, "note from A");
    await editLibrary(a, "Title", "Library title from A");

    await restarts(b, () => (how === "the writing tab closes" ? a.close() : takeOver(b).click()));
    if (how === "the writing tab closes") await expect(b.getByText(/^The other tab closed, so this tab reloaded/)).toBeVisible();
    await writeNote(b, "note from B");
    await expectStored(b, "note from B");
    expect(await notes(b)).toEqual(["note from A", "note from B"]);
    await editLibrary(b, /Summary|Description/i, "Library text from B");
    await expectStored(b, "Library title from A");
    if (how === "the other tab takes over") await expect(takeOver(a)).toBeVisible();
  });
}

test("a note finished just before another tab takes over is not lost", async ({ context }) => {
  const { a, b } = await twoTabs(context);
  // Stop this tab's clock, so that its autosave is still waiting when it loses the role.
  await a.clock.install();
  await a.clock.pauseAt(Date.now() + 60_000);
  await writeNote(a, "last words");
  await restarts(b, () => takeOver(b).click());
  await a.close(); // the note is in no page's memory now
  await b.reload(); // at the latest, the next start stores it
  await expectStored(b, "last words");
});

test("Undo in a tab counts like an edit: a tab that loses the role keeps it, and a read-only tab stores nothing", async ({ context }) => {
  const undo = (page: Page) => page.getByRole("button", { name: "Undo note change" });
  const { a, b } = await twoTabs(context);
  await writeNote(a, "kept");
  await writeNote(a, "taken back");
  await expectStored(a, "taken back");
  await a.clock.install();
  await a.clock.pauseAt(Date.now() + 60_000); // its autosave waits
  await undo(a).click();
  await undo(a).click();
  await restarts(b, () => takeOver(b).click());
  await expect.poll(() => notes(b)).toEqual(["kept"]);

  await a.close();

  // A read-only tab takes notes that it cannot store. Undo there is no more than that.
  const c = await context.newPage();
  await c.goto(b.url());
  await expect(takeOver(c)).toBeVisible({ timeout: 20_000 });
  await writeNote(c, "not stored");
  await undo(c).click();
  await expect(c.getByRole("list", { name: "Notes on this item" })).not.toContainText("not stored");
  await c.waitForTimeout(2_000); // longer than an autosave waits
  expect(await notes(b)).toEqual(["kept"]);
});

test("a person who types in the read-only tab is asked before it reloads, and keeps the note", async ({ context }) => {
  const { a, b } = await twoTabs(context);
  // It cannot store anything, so the notice for a part that did not load must not wait for that.
  await writeNote(b, "given up");
  await b.evaluate(() => window.dispatchEvent(new Event("vite:preloadError")));
  await restarts(b, () => b.getByRole("alert").getByRole("button", { name: "Reload" }).click(), false);

  await wholeImage(b).click();
  await noteText(b).pressSequentially("typed in the read-only tab");
  await a.close();
  const reload = b.getByRole("button", { name: "Reload and edit" });
  await expect(reload).toBeVisible();
  await b.route("**/studio/", (route) => route.abort()); // offline, a reload would lose the page
  await reload.click();
  await expect(b.getByText(/Archie can't be reached/)).toBeVisible();
  await b.unrouteAll();
  await expect(noteText(b)).toHaveValue("typed in the read-only tab");
  await restarts(b, () => reload.click());
  await expectStored(b, "typed in the read-only tab");
  expect(await notes(b)).toEqual(["typed in the read-only tab"]);
});

test("with three tabs, each reloads at most once and one of them writes", async ({ context }) => {
  const starts = new Map<Page, number>();
  const open = async () => {
    const page = await context.newPage();
    page.on("load", () => starts.set(page, (starts.get(page) ?? 0) + 1));
    await page.goto("/studio/");
    await expect(libraryButton(page)).toBeVisible();
    return page;
  };
  const a = await open();
  await expect.poll(() => a.evaluate(async () => (await navigator.locks.query()).held!.filter((l) => l.name!.startsWith("archie.writer.")).length)).toBe(1);
  const b = await open(), c = await open();
  for (const page of [b, c]) {
    await expect(takeOver(page)).toBeVisible();
    await libraryButton(page).click();
    await expect(page.getByRole("menuitem", { name: "Open a library folder…" })).toBeDisabled(); // it would replace the writer's work
    await page.keyboard.press("Escape");
  }
  await a.close();
  const banner = (page: Page) => page.getByRole("status").getByRole("button", { name: /^(Take over editing|Reload and edit)$/ });
  const banners = async () => (await banner(b).count()) + (await banner(c).count());
  // Settled: one holds the role, the other waits behind it, and one banner is left.
  const settled = () => expect.poll(async () => [
    await b.evaluate(async () => { const q = await navigator.locks.query(); return [q.held!.filter((l) => l.name!.startsWith("archie.writer.")).length, q.pending!.length]; }).catch(() => null),
    await banners(),
  ], { timeout: 20_000 }).toEqual([[1, 1], 1]);
  await settled();
  await b.waitForTimeout(2000); // a reload that chases the other one would show here
  await settled();
  expect(Math.max(starts.get(b)!, starts.get(c)!)).toBe(2);
});

test("Save works from the moment the stored library is on screen, however late the browser grants the role", async ({ page }) => {
  await page.addInitScript(() => {
    const proto = (globalThis as any).FileSystemDirectoryHandle.prototype;
    for (const name of ["queryPermission", "requestPermission"]) Object.defineProperty(proto, name, { configurable: true, value: async () => "granted" });
    // The native picker cannot be driven. An OPFS directory is a real FileSystemDirectoryHandle.
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder", { create: true });
    const locks = (globalThis as any).LockManager.prototype;
    const request = locks.request;
    locks.request = async function (...args: unknown[]) { await new Promise((r) => setTimeout(r, 1500)); return request.apply(this, args); };
  });
  await page.goto("/studio/");
  await expectStored(page, '"exhibits"');
  await libraryMenu(page, "Library details…");
  await page.getByRole("textbox", { name: "Title" }).first().fill("A stored title");
  await expectStored(page, "A stored title");
  await page.reload();
  await expect(page.getByRole("heading", { name: "A stored title" })).toBeVisible();
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Saved · folder/).first()).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Couldn't save/)).toHaveCount(0);
  const saved = await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle("picked-folder");
    return (await (await folder.getFileHandle("collection.json")).getFile()).text();
  });
  expect(saved).toContain("A stored title");
});

test("a read-only tab can preview the exhibit and export a copy", async ({ context }) => {
  await context.addInitScript(() => { delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; });
  const { b } = await twoTabs(context);
  await b.getByRole("button", { name: "Preview", exact: true }).click();
  const preview = b.getByRole("dialog", { name: "Preview" });
  await expect(preview.locator("archie-viewer").getByRole("heading", { level: 1 })).toBeVisible({ timeout: 40_000 });
  await expect(preview.getByRole("alert")).toHaveCount(0);
  await b.keyboard.press("Escape");

  await openExport(b);
  const surface = b.getByRole("dialog", { name: "Publish" });
  await surface.locator('[data-export="zip"]').click();
  await Promise.all([b.waitForEvent("download"), surface.getByRole("button", { name: "Save copy" }).click()]);
  await expect(takeOver(b)).toBeVisible(); // it did not take the other tab's place
});
