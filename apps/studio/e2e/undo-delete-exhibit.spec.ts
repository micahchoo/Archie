// Undo of a deleted exhibit brings back all of it: its place, notes, sections and media, in storage and in the
// linked folder. And the question before it is never one more click on the same spot.
import { test, expect, type Page } from "@playwright/test";
import { createLocalArticle, openLocalArticle } from "./local-article.js";
import { expectNoteSaved } from "./persisted-targets.js";
import { storedExhibits } from "./stored-text.js";

const FOLDER = "picked-folder";
const undo = (page: Page) => page.getByRole("button", { name: "Undo", exact: true });
const own = (page: Page) => page.locator("main > .grid [data-exhibit] .title");
const card = (page: Page, title: string) => page.locator("main > .grid [data-exhibit]").filter({ hasText: title });
const toLibrary = (page: Page) => page.getByRole("button", { name: /Exhibits/ }).first().click();

async function createEmpty(page: Page, title: string) {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("Start empty", { exact: true }).click();
  await page.locator("#createTitle").fill(title);
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  await expect(page.getByRole("heading", { name: title })).toBeVisible();
  await toLibrary(page);
}

/** Every file of the exhibits in the linked folder, with its size. */
const folderFiles = (page: Page) => page.evaluate(async (name) => {
  const out: string[] = [];
  const walk = async (dir: any, prefix: string) => {
    for await (const [child, handle] of dir.entries()) {
      if (handle.kind === "directory") await walk(handle, `${prefix}${child}/`).catch(() => {}); // deleted as we looked
      else if (prefix) out.push(`${prefix}${child}`);
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true }), "");
  return out.sort();
}, FOLDER);

test("an open exhibit comes back with its note, its section and its place, also in the linked folder", async ({ page }) => {
  await page.addInitScript((name) => {
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  }, FOLDER);
  await openLocalArticle(page);
  const slug = new URL(page.url()).hash.split("/")[1]!;
  await page.getByRole("button", { name: /^Narrative / }).click();
  await page.getByRole("button", { name: /Add a section/ }).click();
  await page.getByRole("textbox", { name: "Section title" }).fill("The bath");
  await page.getByRole("textbox", { name: "Section title" }).press("Tab");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await toLibrary(page);
  await createEmpty(page, "Another");
  await page.keyboard.press("Control+s");
  await expect.poll(async () => (await folderFiles(page)).filter((p) => p.startsWith(`${slug}/assets/`)).length, { timeout: 20_000 }).toBe(5);

  await card(page, "voynich").click();
  await page.locator("[data-plate-id]").first().click();
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region textarea").first().fill("The bath is green");
  await page.locator(".note-editor-region textarea").first().blur();
  await expectNoteSaved(page, "The bath is green");
  await expect.poll(() => page.evaluate(async ([name, slug]) => {
    const dir = await (await (await navigator.storage.getDirectory()).getDirectoryHandle(name!)).getDirectoryHandle(slug!);
    const walk = async (d: any): Promise<string> => {
      let text = "";
      for await (const [child, h] of d.entries()) {
        if (h.kind === "directory") text += await walk(h).catch(() => "");
        else if (child.endsWith(".json")) text += await h.getFile().then((f: File) => f.text(), () => "");
      }
      return text;
    };
    return walk(dir);
  }, [FOLDER, slug]), { timeout: 20_000 }).toContain("The bath is green");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  const saved = await folderFiles(page);

  await page.getByRole("button", { name: "Details — voynich" }).click();
  await page.getByRole("button", { name: "Delete exhibit…" }).click();
  const question = page.getByRole("alertdialog", { name: "Delete “voynich”?" });
  await expect(question).toContainText("It goes with its 5 media items and all notes.");
  await expect(question.getByRole("button", { name: "Cancel" })).toBeFocused();
  await question.getByRole("button", { name: "Delete exhibit" }).click();
  await expect(page.getByText("Deleted “voynich” and its 5 media items.")).toBeVisible();
  await expect(own(page)).toHaveText(["Another"]);
  await expect.poll(async () => (await folderFiles(page)).filter((p) => p.startsWith(`${slug}/`)), { timeout: 20_000 }).toEqual([]);

  await expect(undo(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(own(page)).toHaveText(["voynich", "Another"]);
  await expect(card(page, "voynich")).toBeFocused();
  await expect(undo(page)).toHaveCount(0);
  await expect.poll(() => folderFiles(page), { timeout: 20_000 }).toEqual(saved);

  for (const reload of [false, true]) {
    if (reload) { await toLibrary(page); await page.reload(); }
    await card(page, "voynich").click();
    await expect(page.getByRole("button", { name: /The bath/ })).toBeVisible();
    await page.locator("[data-plate-id]").first().click();
    await expect(page.getByRole("list", { name: "Notes on this object" })).toContainText("The bath is green");
    await page.getByRole("button", { name: "Overview", exact: true }).click();
  }
});

test("a double click on Delete deletes nothing, and the whole library comes back at once", async ({ page }) => {
  await page.goto("/studio/");
  for (const title of ["Alpha", "Beta", "Gamma"]) await createEmpty(page, title);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /Select all \(3\)/ }).click();
  // The dialog loads when it is first asked for. From then on it is there before the second half of a double click.
  await page.getByRole("button", { name: "Delete 3…" }).click();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(size);
    await page.getByRole("button", { name: "Delete 3…" }).dblclick();
    await expect(page.getByRole("alertdialog", { name: "Delete all 3 exhibits?" })).toBeVisible();
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(own(page)).toHaveText(["Alpha", "Beta", "Gamma"]);
  }
  await page.getByRole("button", { name: "Delete 3…" }).click();
  await page.getByRole("button", { name: "Delete 3 exhibits" }).click();
  await expect(page.getByText("Deleted 3 exhibits.")).toBeVisible();
  await expect(own(page)).toHaveCount(0);
  await undo(page).click();
  await expect(own(page)).toHaveText(["Alpha", "Beta", "Gamma"]);
  await expect.poll(async () => (await storedExhibits(page)).map((e) => e.title)).toEqual(expect.arrayContaining(["Alpha", "Beta", "Gamma"]));
});

test("Undo stays while other exhibits are opened, and ends for an address that is used again", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region textarea").first().fill("The old note");
  await page.locator(".note-editor-region textarea").first().blur();
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await toLibrary(page);
  await createEmpty(page, "Beta");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.getByRole("button", { name: /Select all \(2\)/ }).click();
  await page.getByRole("button", { name: "Delete 2…" }).click();
  await page.getByRole("button", { name: "Delete 2 exhibits" }).click();
  await expect(page.getByText("Deleted 2 exhibits.")).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "Exhibit selection" })).toHaveCount(0); // nothing left to select

  await createLocalArticle(page); // the same folder, so the same address
  await expect(page.getByRole("button", { name: /Whole image/ })).toBeVisible();
  await expect(page.getByText("The old note")).toHaveCount(0);
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await toLibrary(page);
  await expect(page.getByText("Deleted “Beta”.")).toBeVisible();
  await undo(page).click();
  await expect(own(page)).toHaveText(["voynich", "Beta"]);
});

test("a reload after a delete leaves no part of the exhibit behind for the next one with its name", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region textarea").first().fill("The old note");
  await page.locator(".note-editor-region textarea").first().blur();
  await expectNoteSaved(page, "The old note");
  await page.getByRole("button", { name: "Overview", exact: true }).click();
  await page.getByRole("button", { name: "Details — voynich" }).click();
  await page.getByRole("button", { name: "Delete exhibit…" }).click();
  await page.getByRole("button", { name: "Delete exhibit", exact: true }).click();
  await expect(undo(page)).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: /New exhibit/ }).first()).toBeVisible();
  await expect(undo(page)).toHaveCount(0);
  await createLocalArticle(page);
  await expect(page.getByRole("button", { name: /Whole image/ })).toBeVisible();
  await expect(page.getByText("The old note")).toHaveCount(0);
});

test("notes that wait for a place go with their exhibit, and come back only with it", async ({ page }) => {
  await openLocalArticle(page);
  const waiting = page.getByRole("list", { name: "Notes to place on this image" });
  const remove = async () => {
    await page.getByRole("button", { name: "Overview", exact: true }).click();
    await page.getByRole("button", { name: "Details — voynich" }).click();
    await page.getByRole("button", { name: "Delete exhibit…" }).click();
    await page.getByRole("button", { name: "Delete exhibit", exact: true }).click();
    await expect(undo(page)).toBeVisible();
  };
  await page.getByLabel("Add notes from a CSV file").setInputFiles({
    name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from("object,comment\narticle,Waits for its box\n"),
  });
  await expect(waiting).toContainText("Waits for its box");

  await remove();
  await undo(page).click();
  await expect(own(page)).toHaveText(["voynich"]);
  await page.reload();
  await card(page, "voynich").click();
  await page.locator("[data-plate-id]").first().click();
  await expect(waiting).toContainText("Waits for its box");

  await remove();
  await createLocalArticle(page); // the same folder, so the same address
  await page.reload();
  await expect(page.getByRole("button", { name: /Whole image/ })).toBeVisible();
  await expect(page.getByText("No notes on this media item yet", { exact: false })).toBeVisible();
  await expect(page.getByText("Waits for its box")).toHaveCount(0);
});
