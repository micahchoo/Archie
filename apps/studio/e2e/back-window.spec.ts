// Back closes what lies on top of the page (src/back-step.ts, ADR-0024). The history itself is in src/back-step.test.ts.
import { resolve } from "node:path";
import { devices, expect, test, type Page } from "@playwright/test";
import { keepExample, openExport, toPage } from "./exhibit-pages.js";
import { chooseFiles, chooseFolder } from "./from-computer.js";

const { defaultBrowserType: _, ...PIXEL } = devices["Pixel 7"];
const hash = (page: Page) => page.evaluate(() => location.hash);
const newExhibit = async (page: Page) => { await page.getByRole("button", { name: /New exhibit/ }).first().click(); return page.getByRole("dialog", { name: /exhibit/i }); };
const picture = (name: string) => resolve(process.cwd(), "public/voynich", name);

test.describe("on a phone", () => {
  test.use(PIXEL);

  test("Back closes the details of an item, then a menu, and then leaves the page; Forward opens no window", async ({ page }) => {
    await keepExample(page, "about");
    await toPage(page, "Items");
    const here = await hash(page), details = page.getByRole("dialog", { name: "Item details" });
    await page.getByRole("button", { name: /^Details — / }).first().tap();
    await details.getByPlaceholder("Name this item").fill("Named here");
    await page.goBack();
    await expect(details).toHaveCount(0);
    expect(await hash(page)).toBe(here);
    await expect(page.getByText("Named here").first()).toBeVisible();
    await page.goForward();
    await expect.poll(() => page.evaluate(() => history.state.step)).toBe(1); // Forward has been there
    await expect(details).toHaveCount(0);
    expect(await hash(page)).toBe(here);

    const menu = page.getByRole("button", { name: "About this app", exact: true });
    await page.getByRole("button", { name: "More", exact: true }).tap();
    await expect(menu).toBeVisible();
    await page.goBack();
    await expect(menu).toBeHidden();
    // From a row of the menu to a window: the window has the step now.
    await page.getByRole("button", { name: "More", exact: true }).tap();
    await menu.tap();
    const about = page.getByRole("dialog", { name: /About/ });
    await expect(about).toBeVisible();
    await page.goBack();
    await expect(about).toHaveCount(0);
    expect(await hash(page)).toBe(here);
    await page.goBack();
    await expect.poll(() => hash(page)).toMatch(/\/about$/);
  });

  test("Back from what a section shows leads to its text", async ({ page }) => {
    await keepExample(page, "about");
    await toPage(page, "Narrative");
    const here = await hash(page), shows = page.getByRole("dialog", { name: /^What section \d+ shows$/ });
    await page.getByRole("button", { name: /Show or change/ }).tap();
    await expect(shows).toBeVisible();
    await page.goBack();
    await expect(shows).toHaveCount(0);
    expect((await hash(page)).split("/")[2]).toBe(here.split("/")[2]);
    await expect(page.locator(".text")).toBeVisible();
    // Closed by its own button: the next Back leaves the page.
    await page.getByRole("button", { name: /Show or change/ }).tap();
    await page.getByRole("button", { name: "Back to the text" }).tap();
    await expect(shows).toHaveCount(0);
    await page.goBack();
    await expect.poll(() => hash(page)).toMatch(/\/about$/);
  });

  test("a menu in a window closes before the window, and two quick presses close a window and leave the page", async ({ page }) => {
    await keepExample(page, "about");
    await toPage(page, "Items");
    const details = page.getByRole("dialog", { name: "Item details" }), field = details.getByRole("listbox");
    const open = () => page.getByRole("button", { name: /^Details — / }).first().tap();
    await open();
    await details.getByRole("tab", { name: /Metadata/ }).tap();
    await details.getByRole("button", { name: "Add a field" }).tap();
    await expect(field).toBeVisible();
    await page.goBack();
    await expect(field).toHaveCount(0);
    await expect(details).toBeVisible();
    await page.goBack();
    await expect(details).toHaveCount(0);
    expect(await hash(page)).toMatch(/copy$/);
    await open();
    await expect(details).toBeVisible();
    await page.evaluate(() => { history.back(); setTimeout(() => history.back(), 20); });
    await expect.poll(() => hash(page)).toMatch(/\/about$/);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("a link to a deep place: a window opened and closed there does not hold the person back, and the next one still closes", async ({ page }) => {
    await keepExample(page, "about");
    await page.goto("about:blank");
    await page.goto("/studio/#/voynich-reading-copy/narrative");
    const show = page.getByRole("button", { name: /Show or change/ }), shows = page.getByRole("dialog", { name: /^What section \d+ shows$/ });
    for (let n = 0; n < 2; n++) {
      await show.tap();
      await page.getByRole("button", { name: "Back to the text" }).tap();
      await expect(shows).toHaveCount(0);
    }
    await show.tap();
    await expect(shows).toBeVisible();
    await page.goBack();
    await expect(shows).toHaveCount(0);
    await expect(page.locator(".text")).toBeVisible();
    await page.goBack();
    await expect.poll(() => page.url()).not.toContain("/narrative"); // Firefox does not count a blank page
  });

  test("Back in New exhibit asks before the photos and the title go, and never leaves Archie", async ({ page }) => {
    await page.goto("/studio/");
    const dialog = await newExhibit(page), title = page.getByLabel("Exhibit title");
    await chooseFiles(page, [picture("script.jpg"), picture("herbal.jpg")]);
    await title.fill("Twelve photos");
    const asked: string[] = [];
    page.once("dialog", (d) => { asked.push(d.message()); void d.dismiss(); });
    await page.goBack();
    await expect.poll(() => asked).toEqual([expect.stringContaining("What you chose and typed")]);
    await expect(title).toHaveValue("Twelve photos");
    await expect(dialog.getByText(/2 (images|pictures|files)/).first()).toBeVisible();
    // It can be asked again, and then it goes.
    await expect.poll(() => page.evaluate(() => history.state.step)).toBe(1);
    page.once("dialog", (d) => { asked.push(d.message()); void d.accept(); });
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    expect(asked).toHaveLength(2);
    await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
    // With nothing chosen there is nothing to ask.
    await newExhibit(page);
    await page.goBack();
    await expect(dialog).toHaveCount(0);
    expect(await hash(page)).toBe("#/");
  });

  test("an exhibit that a window made has the library behind it, and a reload with a window open keeps Back", async ({ page }) => {
    await page.goto("/studio/");
    await newExhibit(page);
    await chooseFolder(page, resolve(process.cwd(), "public/voynich"));
    await page.getByRole("button", { name: /Create exhibit/ }).tap();
    await expect(page.getByRole("group", { name: "Items — reading order" })).toBeVisible({ timeout: 15_000 });
    const here = await hash(page);
    await page.getByRole("button", { name: /^Details — / }).first().tap();
    await expect(page.getByRole("dialog", { name: "Item details" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("group", { name: "Items — reading order" })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await hash(page)).toBe(here);
    await page.goBack();
    await expect.poll(() => hash(page)).toBe("#/");
    await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  });
});

test("with a mouse, Back closes a window too, and a menu leaves what Forward leads to", async ({ page }) => {
  await keepExample(page, "about");
  await toPage(page, "Notes");
  await page.goBack();
  await expect.poll(() => hash(page)).toMatch(/\/about$/);
  await page.getByRole("button", { name: "Help" }).click();
  await expect(page.getByRole("menuitem", { name: "About this app" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goForward();
  await expect.poll(() => hash(page)).toMatch(/\/notes$/);

  await page.getByRole("button", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "About this app" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await hash(page)).toMatch(/\/notes$/);
});

test("a window that closes as Archie reloads does not stop the reload", async ({ page }) => {
  await page.goto("/studio/");
  await expect(await newExhibit(page)).toBeVisible();
  await page.evaluate(() => { (window as any).old = true; });
  await page.evaluate(() => { location.reload(); document.querySelector<HTMLElement>(".canvas-scrim")!.click(); }).catch(() => {}); // the page goes away under it
  await expect.poll(() => page.evaluate(() => (window as any).old).catch(() => true)).toBeUndefined();
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
});

test("Back does not stop an import that runs", async ({ page }) => {
  let go = () => {};
  const held = new Promise<void>((r) => { go = r; });
  const one = (id: string) => ({ "@context": "http://iiif.io/api/presentation/3/context.json", id: `https://iiif.test/${id}.json`, type: "Manifest", label: { en: [id] }, items: [{ id: `https://iiif.test/${id}/c`, type: "Canvas", width: 4, height: 3, items: [{ id: `https://iiif.test/${id}/p`, type: "AnnotationPage", items: [{ id: `https://iiif.test/${id}/a`, type: "Annotation", motivation: "painting", target: `https://iiif.test/${id}/c`, body: { id: `https://iiif.test/${id}.jpg`, type: "Image", format: "image/jpeg", width: 4, height: 3 } }] }] }] });
  await page.route("https://iiif.test/**", async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1), json = (body: object) => route.fulfill({ json: body, headers: { "access-control-allow-origin": "*" } });
    if (name === "all.json") return json({ "@context": "http://iiif.io/api/presentation/3/context.json", id: "https://iiif.test/all.json", type: "Collection", label: { en: ["All"] }, items: ["one", "two"].map((id) => ({ id: `https://iiif.test/${id}.json`, type: "Manifest", label: { en: [id] } })) });
    if (name === "two.json") await held;
    return name.endsWith(".json") ? json(one(name.slice(0, -5))) : route.fulfill({ status: 404 });
  });
  await page.goto("/studio/");
  await newExhibit(page);
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByRole("dialog").getByRole("textbox").first().fill("https://iiif.test/all.json");
  await page.getByRole("dialog").getByRole("button", { name: /^(Create|Import)/ }).last().click();
  const runs = page.getByRole("heading", { name: "Importing…" });
  await expect(runs).toBeVisible();
  await page.goBack();
  await expect.poll(() => page.evaluate(() => history.state.step)).toBe(1);
  await expect(runs).toBeVisible();
  go();
  await expect(runs).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole("dialog").getByText(/2 (exhibits|of 2)/).first()).toBeVisible(); // both came: nothing was cancelled
});

for (const way of ["Back", "Escape"] as const) {
  test(`a copy that is being made goes on when ${way} closes its window, and the page says how it ended`, async ({ page }) => {
    await page.addInitScript(() => { delete (window as any).showSaveFilePicker; }); // a save is then a download
    await page.goto("/studio/");
    await newExhibit(page);
    await chooseFolder(page, resolve(process.cwd(), "public/voynich"));
    await page.getByRole("button", { name: /Create exhibit/ }).click();
    await expect(page.getByRole("group", { name: "Items — reading order" })).toBeVisible({ timeout: 15_000 });
    const dialog = page.getByRole("dialog"), work = dialog.getByRole("button", { name: "Saving…" }), show = page.getByRole("button", { name: "Show", exact: true });
    const close = async () => { await (way === "Back" ? page.goBack() : page.keyboard.press("Escape")); await expect(dialog).toHaveCount(0); };
    await openExport(page);
    await dialog.getByText("Work on it together").click();
    await expect(dialog.getByRole("button", { name: "Save copy" })).toBeEnabled();
    await page.evaluate(() => { // a large library takes long to read
      const { getFile } = FileSystemFileHandle.prototype, held = new Promise<void>((go) => { (window as any).go = go; });
      FileSystemFileHandle.prototype.getFile = async function () { await held; return getFile.call(this); };
      const make = URL.createObjectURL;
      URL.createObjectURL = (of) => { if ((window as any).breaks) throw new Error("There is no space for the file."); return make(of); };
      (window as any).breaks = true;
    });
    await dialog.getByRole("button", { name: "Save copy" }).click();
    await expect(work).toBeVisible();
    await close();
    // The button leads back to the work, and not to the first question.
    await openExport(page);
    await expect(work).toBeVisible();
    await close();
    await page.evaluate(() => (window as any).go());
    await expect(page.getByText("Archie couldn't save your copy. There is no space for the file.")).toBeVisible();
    await show.click();
    await expect(dialog.getByText("There is no space for the file.")).toBeVisible();
    await expect(show).toHaveCount(0);

    await page.evaluate(() => {
      const { getFile } = FileSystemFileHandle.prototype, held = new Promise<void>((go) => { (window as any).go = go; });
      FileSystemFileHandle.prototype.getFile = async function () { await held; return getFile.call(this); };
      (window as any).breaks = false;
    });
    await dialog.getByRole("button", { name: "Save copy" }).click();
    await expect(work).toBeVisible();
    await close();
    const file = page.waitForEvent("download");
    await page.evaluate(() => (window as any).go());
    await file;
    await expect(page.getByText("Your copy is saved.", { exact: true })).toBeVisible();
    await show.click();
    await expect(dialog.getByRole("heading", { name: "Your working copy is saved." })).toBeVisible();
    // It was seen. The next export begins at the start.
    await page.keyboard.press("Escape");
    await openExport(page);
    await expect(dialog.getByRole("heading", { name: "Export a copy" })).toBeVisible();
  });
}
