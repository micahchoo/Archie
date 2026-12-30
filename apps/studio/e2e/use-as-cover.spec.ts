// "Use as cover": from the Items page, from the pencil window and from the panel of an open item. The sign on the item,
// what is stored, the card in the library, and Undo.
import { expect, test, type Page } from "@playwright/test";
import { readStored } from "./stored-text.js";

const picture = (colour: string) => `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='80' height='60'><rect width='80' height='60' fill='${colour}'/></svg>`;
const [RED, BLUE, GREEN] = ["red", "blue", "green"].map(picture) as [string, string, string];

/** An exhibit of the author's, with three pictures. Its Items page is open. */
async function dresses(page: Page) {
  await page.goto("/studio/");
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await page.evaluate(async (sources) => {
    const store = await import("/studio/src/store.ts" as string), meta = await store.loadLibraryMeta();
    const objects = sources.map((source, i) => ({ id: `dress-${i + 1}`, source, label: `Dress ${i + 1}`, width: 80, height: 60 }));
    await store.saveLibraryMeta({ ...meta, exhibits: [...meta.exhibits, { id: "ex-dresses", slug: "dresses", title: "Dresses", objects }] });
  }, [RED, BLUE, GREEN]);
  await page.reload();
  await page.locator('[data-exhibit="dresses"]').first().click();
  await expect(page.getByRole("combobox", { name: "View items as" })).toBeVisible();
}
const stored = (page: Page) => readStored(() => page.evaluate(async () => {
  const store = await import("/studio/src/store.ts" as string);
  return (await store.loadLibraryMeta()).exhibits.find((e: any) => e.slug === "dresses").coverItem ?? null;
}));

test("another item becomes the cover, in each of the three places, and Undo gives the first one back", async ({ page }) => {
  await dresses(page);
  const items = page.getByRole("group", { name: "Items — reading order" }).locator("[data-row]");
  const sign = (n: number) => items.nth(n).getByText("Cover", { exact: true }), undo = page.getByRole("button", { name: "Undo", exact: true }).first();
  await expect(sign(0)).toBeVisible();

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await items.nth(0).locator("[data-plate-id]").click();
  await page.getByRole("button", { name: "More for the selected items" }).click();
  await expect(page.getByRole("menuitem", { name: "Rights…" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Use as cover" }), "it is the cover").toHaveCount(0);
  await page.keyboard.press("Escape");
  await items.nth(0).locator("[data-plate-id]").click();
  await items.nth(1).locator("[data-plate-id]").click();
  await page.getByRole("button", { name: "More for the selected items" }).click();
  await page.getByRole("menuitem", { name: "Use as cover" }).click();
  await expect(sign(1)).toBeVisible();
  await expect(sign(0)).toHaveCount(0);
  await expect(page.getByText("“Dress 2” is the cover of “Dresses” now. Visitors see it after your next publish.").first()).toBeVisible();
  await expect.poll(() => stored(page)).toBe("dress-2");
  await undo.click();
  await expect(sign(0)).toBeVisible();
  await expect.poll(() => stored(page)).toBeNull();
  await page.getByRole("button", { name: "Done", exact: true }).click();

  await items.nth(1).getByRole("button", { name: /^Details/ }).click();
  const drawer = page.getByRole("dialog", { name: "Item details" });
  await drawer.getByRole("button", { name: "Use as cover" }).click();
  await expect(drawer.getByRole("button", { name: "This is the cover" }), "the keyboard stays on it").toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sign(1)).toBeVisible();

  await items.nth(0).locator("[data-plate-id]").click();
  const panel = page.getByLabel("This item and its notes");
  await panel.getByRole("button", { name: "Use as cover" }).click();
  await expect(panel.getByRole("button", { name: "This is the cover" })).toBeVisible();
  await expect.poll(() => stored(page)).toBe("dress-1");
  await undo.click();
  await expect(panel.getByRole("button", { name: "Use as cover" })).toBeVisible();
});

test("the card in the library has the picture of the cover, and of the next item when the cover is hidden", async ({ page }) => {
  await dresses(page);
  const items = page.getByRole("group", { name: "Items — reading order" }).locator("[data-row]");
  const card = page.locator('[data-exhibit="dresses"] img').first();
  const toLibrary = async () => { await page.goto("/studio/#/"); await expect(card).toBeVisible(); };
  const back = async () => { await page.goBack(); await expect(items.nth(1)).toBeVisible(); };
  await items.nth(1).getByRole("button", { name: /^Details/ }).click();
  await page.getByRole("dialog", { name: "Item details" }).getByRole("button", { name: "Use as cover" }).click();
  await page.keyboard.press("Escape");
  await toLibrary();
  await expect(card).toHaveAttribute("src", BLUE);
  await back();
  await items.nth(1).locator("[data-plate-id]").click();
  await page.getByLabel("This item and its notes").getByRole("checkbox", { name: "Hide from visitors" }).check();
  await toLibrary();
  await expect(card).toHaveAttribute("src", RED);
});
