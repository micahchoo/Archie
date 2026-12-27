import { expect, type Page } from "@playwright/test";
import { serveRosettes } from "./local-rosettes.js";

const TEMPLATE_HASH = "#/voynich-rosettes/o/ex-voynich.o9";
const COPY_HASH = "#/voynich-rosettes-copy/o/ex-voynich.o9";

/** Fork the seeded Rosettes example and open the copy's object editor. Templates are never published,
 *  so a fresh profile has nothing publishable until this runs. */
export async function forkExample(page: Page): Promise<void> {
  await serveRosettes(page);
  await page.goto(`/studio/${TEMPLATE_HASH}`);
  await page.getByRole("button", { name: /^Keep a copy$/i }).click();
  await expect(page).toHaveURL(/voynich-rosettes-copy/);
  // keepCopy (App.svelte) lands on the copy's EXHIBIT, and the publish controls live in the
  // object-editor header, so step into the object. The copy keeps its source's object ids.
  await page.goto(`/studio/${COPY_HASH}`);
}
