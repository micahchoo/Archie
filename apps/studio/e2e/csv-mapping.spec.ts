// The notes-CSV picker lives in the editor, so the mapping dialog has to open there. The zero-config
// path (a header Archie recognises) is FLOW-037; this is the other branch.
import { test, expect } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";

test("a CSV with unfamiliar column names opens the mapping dialog in the editor and imports", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByLabel("Add notes from a CSV file").setInputFiles({
    name: "field-notes.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Plate,Remark\narticle,Mapped from the editor\n"),
  });

  const dialog = page.getByRole("dialog", { name: "Map your columns" });
  await expect(dialog).toBeVisible();
  // Still in the editor: the dialog came to the author, not the other way round.
  await expect(page.getByLabel("This item and its notes")).toBeVisible();

  // Nothing is wrong yet: the form says what it needs, and not in red.
  await expect(dialog.getByText("Choose the column with the item and the column with the note text.")).toBeVisible();
  await expect(dialog.locator(".refusal")).toHaveCount(0);
  await expect(dialog.getByLabel("What “Plate” holds").locator("option:checked")).toHaveText("Don't import");

  await dialog.getByLabel("What “Plate” holds").selectOption({ value: "object" });
  await dialog.getByLabel("What “Remark” holds").selectOption({ value: "comment" });
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toBeHidden();
  // The sheet has no region columns, so the note waits for its box rather than landing on the canvas.
  await expect(page.getByLabel("This item and its notes")).toContainText("Mapped from the editor");
});

test("columns that are called Item and note text are recognised, so Import is the only press", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByLabel("Add notes from a CSV file").setInputFiles({
    name: "field-notes.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Item,note text\narticle,Read by its own name\n"),
  });
  const dialog = page.getByRole("dialog", { name: "Map your columns" });
  await expect(dialog.getByLabel("What “note text” holds")).toHaveValue("comment");
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(page.getByLabel("This item and its notes")).toContainText("Read by its own name");
});
