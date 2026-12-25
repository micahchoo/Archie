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
  await expect(page.getByRole("navigation", { name: "Exhibit objects" })).toBeVisible();

  await dialog.getByLabel("Annotation role for Plate").selectOption({ value: "object" });
  await dialog.getByLabel("Annotation role for Remark").selectOption({ value: "comment" });
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toBeHidden();
  // The sheet has no region columns, so the note waits for its box rather than landing on the canvas.
  await expect(page.getByLabel("Notes inspector")).toContainText("Mapped from the editor");
});
