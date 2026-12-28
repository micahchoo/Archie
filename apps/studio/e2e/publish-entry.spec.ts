import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { forkExample } from "./fork-example.js";
import { answerReplace } from "./replace-answer.js";

// THE SPLIT ENTRY POINT (Q-15) — one header control, two verbs.
//
// "Publish" opens the site half (the home card, or the first-run setup); "Export a copy…" opens the
// artifact half directly. Driven, because `intent` is a NEW PROP threaded App → publish-flows →
// Publish.svelte, and a prop can be typed and never destructured while svelte-check reports 0/0
// (.claude/rules/two-typescript-compilers.md — that exact defect shipped a dead Cancel button once).

const IDENTITY_KEY = "archie.displayName.v1";

test.setTimeout(90_000);

test("the two entries are independent — each visit honours the button that opened it", async ({ page }) => {
  await page.addInitScript((key) => {
    try { localStorage.setItem(key, "E2E Tester"); } catch { /* private mode */ }
  }, IDENTITY_KEY);
  await forkExample(page);

  // `intent` is read on OPEN only, so a stale value would make the SECOND visit wrong while the
  // first looked perfect. Both orders, in one test, because that is the failure this catches.
  const dialog = page.getByRole("dialog", { name: "Publish" });

  await page.locator('[data-action="export-a-copy"]').click();
  await expect(dialog.getByRole("heading", { name: /export a copy/i })).toBeVisible();
  await expect(dialog.locator('[data-export="zip"]')).toBeVisible();
  // Not the site question: an ignored `intent` prop lands on the destination screen, which would still
  // pass any assertion about the dialog merely being open.
  await expect(dialog.locator("[data-destination]")).toHaveCount(0);

  // The two readers sit in one group, so an author whose library is too big for one file sees the route
  // that works.
  await expect(dialog.locator(".pair [data-export]")).toHaveCount(2);
  // The single-file row is never pre-greyed: a probe measures the published tree and the export's guard
  // measures raw asset bytes, so only the guard can refuse. The row states the cap up front.
  const single = dialog.locator('.pair [data-export="single-file"]');
  await expect(single).toHaveAttribute("data-available", "true");
  await expect(single).toBeEnabled();
  await expect(single).toContainText(/50 MB/);
  await expect(dialog.locator('.pair [data-export="folder-viewer"]')).toHaveAttribute("data-available", "true"); // Chromium has the picker

  await dialog.getByRole("button", { name: /^Cancel$|^← Back$/ }).first().click();
  await page.keyboard.press("Escape");

  await page.locator("button.publish-signal").click();
  await expect(dialog.getByRole("heading", { name: /where should this library live/i })).toBeVisible();

  await page.keyboard.press("Escape");
  await page.locator('[data-action="export-a-copy"]').click();
  await expect(dialog.getByRole("heading", { name: /export a copy/i })).toBeVisible();
});

test("Publish and Export ask for a name once per visit; another person's library still asks", async ({ page }) => {
  const ask = page.getByRole("dialog", { name: "Your display name" });
  const surface = page.getByRole("dialog", { name: "Publish" });
  const publish = page.locator("button.publish-signal");
  const exportCopy = page.locator('[data-action="export-a-copy"]');
  const skip = ask.getByRole("button", { name: "Skip for now" });

  await page.addInitScript(() => { // native pickers cannot be driven; without them Studio downloads and uploads
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker;
  });

  // Ada keeps a copy and saves it as a file. Its notes carry her name.
  await page.goto("/studio/");
  await page.evaluate((key) => localStorage.setItem(key, "Ada"), IDENTITY_KEY);
  await page.reload(); // the name is read at the start
  await forkExample(page);
  await exportCopy.click();
  await surface.locator('[data-export="zip"]').click();
  const [saved] = await Promise.all([page.waitForEvent("download"), surface.getByRole("button", { name: "Save copy" }).click()]);
  const adasLibrary = readFileSync((await saved.path())!);

  // Then a person with no name starts a visit.
  await page.evaluate((key) => localStorage.removeItem(key), IDENTITY_KEY);
  await page.reload();
  await publish.click();
  await expect(ask).toContainText("including on a published site"); // the name leaves this computer with the notes
  await skip.click();
  await expect(surface).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(surface).toBeHidden();

  for (const entry of [publish, exportCopy]) {
    await entry.click();
    await expect(surface).toBeVisible();
    await expect(ask).toBeHidden();
    await page.keyboard.press("Escape");
    await expect(surface).toBeHidden();
  }

  // Ada's library arrives in the same visit: her notes make the name matter, so Studio asks.
  // Reached with the app's own way back, not a page load, which would start a new visit.
  const openLibrary = page.getByRole("button", { name: "Open a library…" });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), openLibrary.click()]);
  await chooser.setFiles({ name: "ada.archie.zip", mimeType: "application/zip", buffer: adasLibrary });
  await answerReplace(page);
  await expect(ask).toBeVisible({ timeout: 60_000 });
  await skip.click();

  // The answer lasts for the visit only.
  await page.goto("/studio/#/voynich-rosettes-copy/o/ex-voynich.o9");
  await page.reload();
  await exportCopy.click();
  await expect(ask).toBeVisible();
});
