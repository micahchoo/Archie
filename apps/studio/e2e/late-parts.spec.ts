// The parts of Studio that load after the start, when the connection is gone (missing-part.svelte.ts). The start's own two,
// the examples and the change of old ids, are in src/library-boot.test.ts.
import { expect, test, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { keepExample, toPage } from "./exhibit-pages.js";
import { passageOf } from "./narrative-page.js";

const notice = (page: Page) => page.getByRole("alert").filter({ hasText: "Part of Archie didn't load. Reload to continue." });

for (const file of ["cmdk-entry.ts", "CmdK.svelte"]) {
  test(`Cite says so when ${file} does not load, keeps the words that are selected, and works after a reload`, async ({ page }) => {
    await page.route(`**/src/${file}*`, (route) => route.abort());
    await keepExample(page, "about");
    await toPage(page, "Narrative");
    const text = passageOf(page, 1), selected = () => page.evaluate(() => getSelection()!.toString()), cite = page.getByRole("button", { name: "Cite" }).first();
    await text.click();
    await page.keyboard.press("ControlOrMeta+a");
    await page.keyboard.type("As the letter says");
    await page.keyboard.press("ControlOrMeta+Shift+ArrowLeft");
    expect(await selected()).toBe("says");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(notice(page)).toBeInViewport();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(text).toHaveText("As the letter says");
    expect(await selected()).toBe("says");

    await page.unrouteAll();
    await notice(page).getByRole("button", { name: "Reload" }).click();
    await expect(notice(page)).toHaveCount(0);
    await expect(text).toHaveText("As the letter says");
    await text.click();
    await cite.click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
}

test("the words of a note are there after that reload, also when Cite and Reload came right after the last letter", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await openLocalArticle(page);
  await page.route("**/src/cmdk-entry.ts*", (route) => route.abort());
  await page.reload();
  await page.getByRole("button", { name: /Whole image/ }).click();
  const text = page.locator(".note-editor-region").getByRole("textbox").first();
  await text.click();
  await page.keyboard.type("Known from the letter");
  const loaded = page.waitForEvent("load");
  // In one task from the last letter to Reload: faster than any save on a timer.
  const pressed = await text.evaluate(async (el: HTMLTextAreaElement) => {
    el.setRangeText("s", el.value.length, el.value.length, "end");
    el.dispatchEvent(new InputEvent("input", { bubbles: true, data: "s", inputType: "insertText" }));
    const from = performance.now();
    el.setSelectionRange(15, 22);
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", ctrlKey: true, bubbles: true, cancelable: true }));
    const reload = () => [...document.querySelectorAll<HTMLElement>("[role=alert] button")].find((b) => b.textContent?.trim() === "Reload");
    while (!reload()) await new Promise((resolve) => setTimeout(resolve, 5));
    const kept = el.value.slice(el.selectionStart, el.selectionEnd), took = performance.now() - from;
    setTimeout(() => reload()!.click());
    return { kept, took };
  });
  expect(pressed.kept).toBe("letters");
  expect(pressed.took).toBeLessThan(500);
  await loaded;
  await expect(page.getByText("Known from the letters").first()).toBeVisible({ timeout: 15_000 });
});

test("Keep a copy needs nothing more from the network: the work in an example is not lost with the connection", async ({ page }) => {
  await page.goto("/studio/#/voynich-reading/about");
  await expect(page.getByRole("button", { name: "Keep a copy" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const asked: string[] = [];
  await page.route("**/*", (route) => { if (route.request().resourceType() === "script") asked.push(route.request().url()); return route.abort(); });
  await page.getByRole("button", { name: "Keep a copy" }).click();
  await expect(page).toHaveURL(/voynich-reading-copy\/about$/);
  expect(asked).toEqual([]);
  await page.unrouteAll();
  await page.reload();
  await expect(page.getByRole("heading", { name: /\(copy\)/ }).first()).toBeVisible();
});

for (const from of ["the search", "All items"]) {
  test(`${from} says so when its part does not load; the cards stay, and it works after a reload`, async ({ page }) => {
    await page.route("**/src/library-finds.svelte.ts*", (route) => route.abort());
    await keepExample(page, "about");
    await page.goto("/studio/#/");
    const card = page.locator(".card").first(), field = page.getByRole("searchbox", { name: "Search exhibits, items and notes" });
    await expect(card).toBeVisible();
    if (from === "the search") await field.fill("zzz");
    else await page.getByRole("button", { name: /^All items/ }).click();
    await expect(notice(page)).toBeInViewport();
    if (from === "the search") await expect(card).toBeVisible();

    await page.unrouteAll();
    await notice(page).getByRole("button", { name: "Reload" }).click();
    await expect(notice(page)).toHaveCount(0);
    if (from === "All items") return expect(page.locator(".tile").first()).toBeVisible();
    await field.fill("zzz");
    await expect(page.getByText(/No “zzz” in the titles/)).toBeVisible();
  });
}

test("letters that are typed at once after the start are all there when the search arrives, and Escape clears them", async ({ page }) => {
  await keepExample(page, "about");
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.route("**/src/library-finds.svelte.ts*", async (route) => { await new Promise((done) => setTimeout(done, 2500)); await route.continue(); });
  await page.goto("/studio/#/");
  await page.reload();
  const field = page.getByRole("searchbox", { name: "Search exhibits, items and notes" }), card = page.locator(".card").first();
  await field.focus();
  await page.keyboard.type("qzx jkv", { delay: 40 });
  await expect(field).toHaveValue("qzx jkv");
  await expect(card, "the cards stay until the search is here").toBeVisible();
  await expect(page.getByText(/No “qzx jkv” in the titles/)).toBeVisible({ timeout: 20_000 });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("qzx jkv");
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("");
  await expect(card).toBeVisible();
});

for (const part of ["library-finds.svelte.ts", "library-notes.ts"]) {
  test(`when the network goes right after the start, a search without ${part} says what is not here`, async ({ page, context }) => {
    await keepExample(page, "about");
    await page.route(`**/src/${part}*`, (route) => route.abort("internetdisconnected"));
    await page.goto("/studio/#/");
    await page.reload();
    await expect(page.locator(".card").first()).toBeVisible();
    if (part === "library-finds.svelte.ts") await context.setOffline(true);
    await page.getByRole("searchbox", { name: "Search exhibits, items and notes" }).fill("zzz");
    if (part === "library-finds.svelte.ts") return expect(notice(page)).toBeInViewport();
    await expect(page.getByText("The notes could not be read, so they are not searched.")).toBeVisible();
    await expect(page.getByText(/No “zzz” in the titles/), "the titles are searched all the same").toBeVisible();
  });
}
