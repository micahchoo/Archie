import { test, expect, type Page } from "@playwright/test";
import { libraryButton, libraryMenu } from "./exhibit-pages.js";

const search = (page: Page) => page.getByRole("searchbox", { name: "Search exhibits, items and notes" });

/** A library of exhibits with ten items each, stored as Studio stores them. The items have no picture. */
async function seed(page: Page, count: number): Promise<void> {
  await page.goto("/studio/");
  await expect(page.locator(".safety-state")).toHaveText("Saved · this browser"); // the app's own first save is over
  await page.evaluate(async (count) => {
    const store = await import("/studio/src/store.ts" as string);
    const meta = await store.loadLibraryMeta();
    const own = Array.from({ length: count }, (_, i) => ({
      id: `big-${i}`, slug: `big-${i}`, title: `Box ${i}`, changedAt: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
      objects: Array.from({ length: 10 }, (_, j) => ({ id: `big-${i}-${j}`, source: "https://fixture.test/none.jpg", label: `Harbour ${i}, ${j}`, width: 40, height: 30 })),
    }));
    await store.saveLibraryMeta({ ...meta, exhibits: [...meta.exhibits, ...own] });
  }, count);
  await page.reload();
}

test("the examples can be put away for good, and the Library menu brings them back", async ({ page }) => {
  await page.goto("/studio/");
  const example = page.locator('[data-exhibit="voynich-rosettes"]');
  await expect(example).toBeVisible();
  await page.getByRole("button", { name: "Hide examples" }).click();
  await expect(example).toHaveCount(0);
  await expect(libraryButton(page)).toBeFocused(); // the button that was pressed is gone, and here is the way back
  await page.reload();
  await expect(page.getByRole("button", { name: "New exhibit" })).toBeVisible();
  await expect(page.getByRole("button", { name: /Examples/ })).toHaveCount(0);

  await seed(page, 2);
  await search(page).fill("Rosettes");
  await expect(page.getByText("Nothing in this library has “Rosettes”.")).toBeVisible(); // away means away: not in a search either
  await search(page).fill("");

  await libraryMenu(page, "Show examples");
  await expect(example).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /^Examples/ })).toBeVisible();
});

test("in a library of hundreds a letter in the search keeps the cards, shows the first images, and the rest on request", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await seed(page, 300);
  const card = page.locator('[data-exhibit="big-7"]');
  await expect(page.locator("main > ul .title").first()).toHaveText("Box 299"); // the last one worked on
  await card.evaluate((el) => { (el as any).same = true; });
  await search(page).fill("harbour");
  const all = page.getByRole("button", { name: "Show all 3000 items" });
  await expect(all).toBeVisible();
  await expect(page.getByRole("heading", { name: "Items (3000)" })).toBeVisible();
  expect(await page.locator(".tile").count()).toBeLessThan(60);
  expect(await card.evaluate((el) => (el as any).same)).toBe(true); // else each letter would load each picture again

  await search(page).fill("harbour 7,");
  await expect(page.getByRole("heading", { name: "Items (10)" })).toBeVisible();
  await expect(page.locator(".tile")).toHaveCount(10);
  await expect(page.locator("main > ul .title")).toHaveText(["Box 7"]);
  await expect(page.getByRole("button", { name: /^Show all/ })).toHaveCount(0);

  await search(page).fill('"harbour 1"'); // without the marks also the first item of each other box
  await page.getByRole("button", { name: /^Show all/ }).click();
  await expect(page.locator(".tile")).toHaveCount(1110); // 1, 10 to 19 and 100 to 199
});

test("a word of a note, or of an item's details, finds the item; a press on the note opens it", async ({ page }) => {
  await page.route("https://fixture.test/**", (route) => route.abort());
  await seed(page, 3);
  await page.evaluate(async () => {
    const store = await import("/studio/src/store.ts" as string), core = await import("/studio/@id/@render/core" as string), { BASE } = await import("/studio/src/seed-data.ts" as string);
    const meta = await store.loadLibraryMeta();
    const box = meta.exhibits.find((e: { slug: string }) => e.slug === "big-1");
    box.objects[4].metadata = [{ property: "dcterms:date", value: "3 May 1887" }];
    await store.saveLibraryMeta(meta);
    const notes = new core.AnnotationSession(core.asClientId("ada"));
    const say = (value: string) => notes.createNote({ target: core.canvasIdFor(BASE, "big-1", "big-1-7"), body: [{ type: "TextualBody", value, purpose: "commenting" }] });
    say("The **lighthouse** keeper signed here");
    notes.deleteNote(say("A windmill"));
    await notes.save(await store.openExhibitAnnotationsDir("big-1"), { baseUrl: BASE });
  });
  await page.reload();

  await search(page).fill("1887");
  await expect(page.locator(".tile")).toHaveText(["Harbour 1, 4 Box 1 Date: 3 May 1887"]);
  await expect(page.locator("main > ul .card")).toHaveCount(0); // the item is what has the date

  await search(page).fill("windmill");
  await expect(page.getByText("Nothing in this library has “windmill”.")).toBeVisible();
  await search(page).fill("lighthouse");
  const note = page.getByRole("button", { name: /The lighthouse keeper signed here/ });
  await expect(note).toContainText("Harbour 1, 7 · Box 1");
  await note.click();
  await expect(page.getByRole("textbox", { name: "Item name" })).toHaveValue("Harbour 1, 7");
  await expect(page.getByText("lighthouse").first()).toBeVisible();
});

test("on a phone the place of the work is said without a press, and all acts on the library are in one menu", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await seed(page, 30);
  await expect(page.getByText("Saved · only in this browser")).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "More", exact: true }).click();
  for (const act of ["Preview", "Publish library", "Export…", "Open a library file…", "Open a library folder…", "Library details…"]) await expect(page.getByRole("button", { name: act, exact: true })).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Library details…" }).click();
  await expect(page.getByRole("dialog", { name: "Library details" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.evaluate(() => scrollTo(0, 2000));
  await expect(search(page)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "New exhibit" })).toBeInViewport({ ratio: 1 });
});
