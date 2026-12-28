// The import code loads when it is needed. When it cannot be loaded, the person who drops files is told.
import { test, expect } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";

test("files dropped while a part of Studio cannot be loaded are not lost in silence", async ({ page }) => {
  await openLocalArticle(page); // the exhibit is there; now the page opens again with the part missing
  await page.route(/\/ingest-flows\.ts/, (route) => route.abort());
  await page.reload();
  await expect(page.locator(".canvas-plate").first()).toBeVisible();
  const files = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(8)], "photo.jpg", { type: "image/jpeg" }));
    return data;
  });
  await page.locator(".canvas-plate").first().dispatchEvent("drop", { dataTransfer: files });
  await expect(page.getByText(/Couldn't finish adding those files/)).toBeVisible();
});
