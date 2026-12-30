// Undo of a removal brings back all that went, in storage and in the bound folder, not only on the screen.
import { test, expect, type Page } from "@playwright/test";
import { createLocalArticle, openLocalArticle } from "./local-article.js";
import { expectNoteSaved } from "./persisted-targets.js";
import { passageOf, sectionAct, stage, titles, toNarrative, writeSection } from "./narrative-page.js";
import { expectStored, readStored } from "./stored-text.js";
import { aLook } from "./a-look.js";

const FOLDER = "picked-folder";
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const plates = (page: Page) => page.locator("[data-plate-id]").evaluateAll((all) => all.map((p) => p.getAttribute("title")));
/** The overview comes after a save, so a reload right after the click would open the item again. */
async function reloadInOverview(page: Page) {
  await page.getByRole("link", { name: /^Items/ }).click();
  await expect(page).not.toHaveURL(/\/o\//);
  await page.reload();
}

test("an item comes back with its place, its note and its section", async ({ page }) => {
  await openLocalArticle(page);
  const rail = page.getByRole("navigation", { name: "All items" }).locator("[data-obj-id]");
  const order = () => rail.evaluateAll((all) => all.map((o) => o.getAttribute("title")));
  await rail.nth(1).click();
  const before = await order();
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region textarea").first().fill("The bath is green");
  await page.locator(".note-editor-region textarea").first().blur();
  await expectNoteSaved(page, "The bath is green");
  await toNarrative(page);
  await writeSection(page, "The bath", "Women in water");
  await stage(page).getByRole("button", { name: "Change image" }).click();
  await page.getByRole("dialog").getByRole("button", { name: before[1]! }).click();
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.locator("[data-plate-id]").nth(1).click();

  const removeItem = page.getByRole("button", { name: "Remove from exhibit" });
  await removeItem.click();
  await expect(page.getByText("Section “The bath” shows this item.")).toBeVisible();
  await expect(rail).toHaveCount(5);
  await page.getByRole("button", { name: "Remove it anyway" }).click();
  await expect(page.getByText(`Removed “${before[1]}” and its note.`)).toBeVisible();
  await expect(rail).toHaveCount(4);
  await expect(page.locator("[data-obj-id][aria-current=true]")).toHaveAttribute("title", before[2]!); // the next one, not the first

  await expect(undo(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(order).toEqual(before);
  await expect(page.locator("[data-obj-id][aria-current=true]")).toHaveAttribute("title", before[1]!);
  await expect(page.locator("[data-obj-id][aria-current=true]")).toBeFocused();
  await expect(undo(page)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Notes on this item" })).toContainText("The bath is green");
  await expect(page.getByLabel("This item and its notes").getByRole("link", { name: "Section 1" })).toBeVisible();

  await expectNoteSaved(page, "The bath is green");
  await reloadInOverview(page);
  await expect.poll(() => plates(page)).toEqual(before);
  await toNarrative(page);
  await expect(page.getByRole("article", { name: "Section 1: The bath" })).toBeVisible();
  await expect(stage(page)).toContainText(before[1]!);
  await page.goBack();
  await page.locator("[data-plate-id]").nth(1).click();
  await expect(page.getByRole("list", { name: "Notes on this item" })).toContainText("The bath is green");
});

test("many items come back at once, also in the linked folder", async ({ page }) => {
  await page.addInitScript((name) => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  }, FOLDER);
  const files = () => readStored(() => page.evaluate(async (name) => {
    const out: string[] = [];
    const walk = async (dir: any, prefix: string) => {
      for await (const [child, handle] of dir.entries()) {
        if (handle.kind === "directory") await walk(handle, `${prefix}${child}/`);
        else out.push(`${prefix}${child}`);
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }), "");
    return out.filter((p) => /\/(assets[^/]*|canvas)\//.test(p)).sort();
  }, FOLDER));
  await openLocalArticle(page);
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await files()).filter((p) => p.includes("/assets/")).length, { timeout: 20_000 }).toBe(5);
  await expect(page.getByText("Saved", { exact: false }).first()).toBeVisible();
  await expect.poll(async () => (await files()).filter((p) => p.endsWith("/annotations.json")).length, { timeout: 20_000 }).toBe(5); // a save writes these last
  const saved = await files();
  const before = await plates(page);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.locator("[data-plate-id]").nth(0).click();
  await page.locator("[data-plate-id]").nth(3).click();
  await page.keyboard.press("Delete"); // no section shows them, so it needs no second press
  await expect(page.getByText("Removed 2 items.")).toBeVisible();
  await expect(page.locator("[data-plate-id]")).toHaveCount(3);
  await expect.poll(async () => (await files()).filter((p) => p.includes("/assets/")).length, { timeout: 20_000 }).toBe(3);

  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => plates(page)).toEqual(before);
  await expect.poll(files, { timeout: 20_000 }).toEqual(saved);
});

test("two removed sections come back one by one, and the last section needs no question", async ({ page }) => {
  await openLocalArticle(page);
  await toNarrative(page);
  await writeSection(page, "Dawn", "First light");
  await writeSection(page, "Noon", "High sun");
  await sectionAct(page, 1, "Remove");
  await expect(page.getByText("Removed section “Dawn”.")).toBeVisible();
  await expect.poll(() => titles(page)).toEqual(["Noon"]);
  await sectionAct(page, 1, "Remove");
  await expect(page.getByText("Removed section “Noon”. The exhibit opens with its media again.")).toBeVisible();
  await expect.poll(() => titles(page)).toEqual([""]); // a first section to write in, which is not stored

  await undo(page).click();
  await expect.poll(() => titles(page)).toEqual(["Noon"]);
  await expect(page.getByRole("article", { name: "Section 1: Noon" })).toBeFocused();
  await expect(undo(page)).toHaveCount(0); // one press more by habit takes nothing else back
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => titles(page)).toEqual(["Dawn", "Noon"]);
  await expect(passageOf(page, 1)).toHaveText("First light");
  await expect(undo(page)).toHaveCount(0);
  await expectStored(page, "First light");
  await page.reload();
  await expect.poll(() => titles(page)).toEqual(["Dawn", "Noon"]);
});

test("a removal in one exhibit offers no Undo in the next", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: "Remove from exhibit" }).click();
  await expect(undo(page)).toBeVisible();
  await page.getByRole("link", { name: /^Items/ }).click();
  await expect(undo(page)).toBeVisible(); // the same exhibit
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  await createLocalArticle(page, "Another");
  await expect(undo(page)).toHaveCount(0);
});

test("the keyboard goes to Undo after each removal, and at no other time", async ({ page }) => {
  await openLocalArticle(page);
  await toNarrative(page);
  for (const title of ["Dawn", "Noon", "Dusk"]) await writeSection(page, title);
  for (const left of [["Noon", "Dusk"], ["Dusk"], [""]]) {
    await page.getByRole("button", { name: "Section 1: move or remove" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("End"); // Remove is the last act of the menu
    await expect(page.getByRole("menuitem", { name: "Remove" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect.poll(() => titles(page)).toEqual(left);
    await expect(undo(page)).toBeFocused();
    await aLook(page);
  }
  // Another view shows the same line again. An Enter meant for that view must not undo.
  await page.getByRole("link", { name: /^Items/ }).click();
  await expect(page.locator("[data-plate-id]")).toHaveCount(5);
  await expect(undo(page)).toBeVisible();
  await expect(undo(page)).not.toBeFocused();
  await page.locator("[data-plate-id]").first().click();
  await expect(page.getByLabel("This item and its notes")).toBeVisible();
  await expect(undo(page)).toBeVisible();
  await expect(undo(page)).not.toBeFocused();
});

test("after the last item goes, the overview has the keyboard on Undo", async ({ page }) => {
  await openLocalArticle(page);
  const rail = page.getByRole("navigation", { name: "All items" }).locator("[data-obj-id]");
  for (let left = 4; left > 0; left--) {
    await page.getByRole("button", { name: "Remove from exhibit" }).click();
    await expect(rail).toHaveCount(left > 1 ? left : 0); // one item has no column
    await aLook(page);
  }
  await page.getByRole("button", { name: "Remove from exhibit" }).click();
  await expect(page).not.toHaveURL(/\/o\//);
  await expect(undo(page)).toBeFocused();
  await aLook(page);
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-plate-id]")).toHaveCount(1);
});
