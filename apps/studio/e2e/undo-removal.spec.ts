// Undo of a removal brings back all that went, in storage and in the bound folder, not only on the screen.
import { test, expect, type Page } from "@playwright/test";
import { createLocalArticle, openLocalArticle } from "./local-article.js";
import { expectNoteSaved } from "./persisted-targets.js";

const FOLDER = "picked-folder";
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const plates = (page: Page) => page.locator("[data-plate-id]").evaluateAll((all) => all.map((p) => p.getAttribute("title")));
const sections = (page: Page) => page.locator(".sidebar").getByRole("listitem", { name: /^Section \d+: / });
const titles = (page: Page) => sections(page).evaluateAll((all) => all.map((s) => s.getAttribute("aria-label")!.replace(/^Section \d+: /, "")));
/** A section is one row until it is opened. */
const openSection = (page: Page, at: number) => sections(page).nth(at).locator(".row").click();

async function addSection(page: Page, title: string, prose: string) {
  const count = await sections(page).count();
  await page.getByRole("button", { name: /Add a section/ }).click();
  await expect(sections(page)).toHaveCount(count + 1);
  await page.getByRole("textbox", { name: "Section title" }).fill(title);
  await page.keyboard.press("Tab");
  await page.getByRole("textbox", { name: "Section prose" }).fill(prose);
  await page.keyboard.press("Tab");
}

/** The overview comes after a save, so a reload right after the click would open the item again. */
async function reloadInOverview(page: Page) {
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page).not.toHaveURL(/\/o\//);
  await page.reload();
}

test("an item comes back with its place, its note and its section", async ({ page }) => {
  await openLocalArticle(page);
  const rail = page.getByRole("navigation", { name: "Exhibit objects" }).locator("[data-obj-id]");
  const order = () => rail.evaluateAll((all) => all.map((o) => o.getAttribute("title")));
  await rail.nth(1).click();
  const before = await order();
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region textarea").first().fill("The bath is green");
  await page.locator(".note-editor-region textarea").first().blur();
  await expectNoteSaved(page, "The bath is green");
  await page.getByRole("button", { name: /^Narrative / }).click();
  await addSection(page, "The bath", "Women in water");

  const removeItem = page.getByRole("button", { name: "Remove from exhibit" });
  await removeItem.click();
  await expect(page.getByText("Section “The bath” shows this item.")).toBeVisible();
  await expect(rail).toHaveCount(5);
  await page.getByRole("button", { name: "Remove it anyway" }).click();
  await expect(page.getByText(`Removed “${before[1]}” and its note.`)).toBeVisible();
  await expect(rail).toHaveCount(4);
  await expect(page.locator("[data-obj-id][aria-current=true]")).toHaveAttribute("title", before[2]!); // the next one, not the first
  await expect(page.getByText("Its media item was removed.")).toBeVisible();
  await expect(page.getByRole("button", { name: `Show ${before[2]} instead` })).toBeVisible();

  await expect(undo(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(order).toEqual(before);
  await expect(page.locator("[data-obj-id][aria-current=true]")).toHaveAttribute("title", before[1]!);
  await expect(page.locator("[data-obj-id][aria-current=true]")).toBeFocused();
  await expect(undo(page)).toHaveCount(0);
  await expect(page.getByRole("list", { name: "Notes on this object" })).toContainText("The bath is green");
  await expect(page.getByText("Its media item was removed.")).toHaveCount(0);

  await expectNoteSaved(page, "The bath is green");
  await reloadInOverview(page);
  await expect.poll(() => plates(page)).toEqual(before);
  await page.getByRole("button", { name: /The bath/ }).click();
  await expect(page.getByRole("list", { name: "Notes on this object" })).toContainText("The bath is green");
});

test("many items come back at once, also in the linked folder", async ({ page }) => {
  await page.addInitScript((name) => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  }, FOLDER);
  const files = () => page.evaluate(async (name) => {
    const out: string[] = [];
    const walk = async (dir: any, prefix: string) => {
      for await (const [child, handle] of dir.entries()) {
        if (handle.kind === "directory") await walk(handle, `${prefix}${child}/`).catch(() => {}); // deleted as we looked
        else out.push(`${prefix}${child}`);
      }
    };
    await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }), "");
    return out.filter((p) => /\/(assets[^/]*|canvas)\//.test(p)).sort();
  }, FOLDER);
  await openLocalArticle(page);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await files()).filter((p) => p.includes("/assets/")).length, { timeout: 20_000 }).toBe(5);
  await expect(page.getByText("Saved", { exact: false }).first()).toBeVisible();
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
  await page.getByRole("button", { name: /^Narrative / }).click();
  await addSection(page, "Dawn", "First light");
  await addSection(page, "Noon", "High sun");
  const remove = page.getByRole("button", { name: "Remove section" });
  await openSection(page, 0);
  await remove.click();
  await expect(page.getByText("Removed section “Dawn”.")).toBeVisible();
  await expect(sections(page)).toHaveCount(1);
  await remove.click();
  await expect(page.getByText("Removed section “Noon”. The exhibit opens with its media again.")).toBeVisible();
  await expect(sections(page)).toHaveCount(0);

  await undo(page).click();
  await expect.poll(() => titles(page)).toEqual(["Noon"]);
  await expect(page.getByRole("listitem", { name: "Section 1: Noon" })).toBeFocused();
  await undo(page).click();
  await expect.poll(() => titles(page)).toEqual(["Dawn", "Noon"]);
  await expect(page.getByRole("textbox", { name: "Section prose" })).toHaveValue("First light"); // open again, as it was
  await expect(undo(page)).toHaveCount(0);
  await reloadInOverview(page);
  await expect(page.getByRole("button", { name: /Dawn/ })).toBeVisible();
});

test("a removal in one exhibit offers no Undo in the next", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: "Remove from exhibit" }).click();
  await expect(undo(page)).toBeVisible();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(undo(page)).toBeVisible(); // the same exhibit
  await page.getByRole("button", { name: /Exhibits/ }).first().click();
  await createLocalArticle(page, "Another");
  await expect(undo(page)).toHaveCount(0);
});

test("the keyboard goes to Undo after each removal, and at no other time", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: /^Narrative / }).click();
  const add = page.getByRole("button", { name: /Add a section/ });
  for (const count of [1, 2, 3]) {
    await add.click();
    await expect(sections(page)).toHaveCount(count);
  }
  const remove = page.getByRole("button", { name: "Remove section" });
  for (const left of [2, 1, 0]) { // the first two say the same: “Section 1”
    if (left > 0) await openSection(page, 0); // an only section is open
    await remove.focus();
    await page.keyboard.press("Enter");
    await expect(sections(page)).toHaveCount(left);
    await expect(undo(page)).toBeFocused();
  }
  // Another view shows the same line again. An Enter meant for that view must not undo.
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await expect(page.locator("[data-plate-id]")).toHaveCount(5);
  await expect(undo(page)).toBeVisible();
  await expect(undo(page)).not.toBeFocused();
  await page.locator("[data-plate-id]").first().click();
  await expect(page.getByRole("navigation", { name: "Exhibit objects" })).toBeVisible();
  await expect(undo(page)).toBeVisible();
  await expect(undo(page)).not.toBeFocused();
});

test("after the last item goes, the overview has the keyboard on Undo", async ({ page }) => {
  await openLocalArticle(page);
  const rail = page.getByRole("navigation", { name: "Exhibit objects" }).locator("[data-obj-id]");
  for (let left = 4; left > 0; left--) {
    await page.getByRole("button", { name: "Remove from exhibit" }).click();
    await expect(rail).toHaveCount(left);
  }
  await page.getByRole("button", { name: "Remove from exhibit" }).click();
  await expect(page).not.toHaveURL(/\/o\//);
  await expect(undo(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("[data-plate-id]")).toHaveCount(1);
});
