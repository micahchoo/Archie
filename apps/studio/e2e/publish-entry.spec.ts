import { readFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { forkExample } from "./fork-example.js";
import { answerReplace } from "./replace-answer.js";

// THE SPLIT ENTRY POINT (Q-15) — one header control, two verbs.
//
// "Publish" opens the site half (the home card, or the first-run setup); "Export…" opens the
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

test("Preview, Publish, Export and Help are in the header of the library, the exhibit page and the editor", async ({ page }) => {
  await forkExample(page);
  const surface = page.getByRole("dialog", { name: "Publish" });
  const preview = page.getByRole("button", { name: "Preview", exact: true });
  const publish = page.getByRole("button", { name: "Publish library", exact: true });
  const exportCopy = page.getByRole("button", { name: "Export…", exact: true });
  const reader = page.getByRole("dialog", { name: "Preview" }).locator("archie-viewer");

  for (const [place, onScreen, readerHeading] of [
    ["#/", "Open a library…", "Archie Library"],
    ["#/voynich-rosettes-copy", "Exhibits", "The Rosettes"],
    ["#/voynich-rosettes-copy/o/ex-voynich.o9", "Overview", "The Rosettes"],
  ] as const) {
    await page.goto(`/studio/${place}`);
    await expect(page.getByRole("button", { name: onScreen })).toBeVisible();
    // No question about a name comes first, although this person never gave one.
    await publish.click();
    await expect(surface.getByRole("heading", { name: /where should this library live/i })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(publish).toBeFocused();
    await exportCopy.click();
    await expect(surface.getByRole("heading", { name: "Export a copy" })).toBeVisible();
    await page.keyboard.press("Escape");

    await preview.click();
    await expect(reader.getByRole("heading", { level: 1 })).toContainText(readerHeading, { timeout: 40_000 });
    await page.keyboard.press("Escape");
    await expect(preview).toBeFocused();

    await page.getByRole("button", { name: "Help" }).click();
    await expect(page.getByRole("menuitem", { name: "Start the tutorial" })).toBeVisible();
    await page.keyboard.press("Escape");
  }

  // The browser's Back leaves the screen that the dialog was opened over, so the dialog goes too.
  for (const [open, dialog] of [[preview, reader], [publish, surface]] as const) {
    await page.goto("/studio/#/");
    await page.goto("/studio/#/voynich-rosettes-copy");
    await expect(page.getByRole("button", { name: "Exhibits" })).toBeVisible();
    await open.click();
    await expect(dialog).toBeVisible();
    await page.goBack();
    await expect(page.getByRole("button", { name: "Open a library…" })).toBeVisible();
    await expect(dialog).toHaveCount(0);
  }
});

test("only a working copy asks for a name; another person's library also does", async ({ page }) => {
  const ask = page.getByRole("dialog", { name: "Your display name" });
  const surface = page.getByRole("dialog", { name: "Publish" });
  const exportCopy = page.locator('[data-action="export-a-copy"]');
  const name = surface.getByRole("textbox", { name: "Your name" });
  const saveCopy = async () => {
    const [saved] = await Promise.all([page.waitForEvent("download"), surface.getByRole("button", { name: "Save copy" }).click()]);
    return readFileSync((await saved.path())!);
  };

  await page.addInitScript(() => { // native pickers cannot be driven; without them Studio downloads and uploads
    delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker;
  });

  await forkExample(page);
  await exportCopy.click();
  await surface.locator('[data-export="zip"]').click();
  await expect(surface.getByRole("textbox")).not.toHaveCount(0);
  await name.fill("Ada");
  await saveCopy();
  await surface.getByRole("button", { name: "Done" }).click();
  expect(await page.evaluate((key) => localStorage.getItem(key), IDENTITY_KEY)).toBe("Ada");

  // The name is known now, so the field is gone. The notes that Ada makes from here carry her name.
  await page.reload();
  await page.getByRole("button", { name: "Whole image" }).click();
  await page.getByRole("textbox", { name: "Comment" }).fill("Seen by Ada");
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await exportCopy.click();
  await surface.locator('[data-export="zip"]').click();
  await expect(name).toHaveCount(0);
  const adasLibrary = await saveCopy();
  await surface.getByRole("button", { name: "Done" }).click();

  // A person with no name opens it: her notes make the name matter, so Studio asks. A skip stores nothing.
  await page.evaluate((key) => localStorage.removeItem(key), IDENTITY_KEY);
  await page.goto("/studio/#/");
  await page.reload();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Open a library…" }).click()]);
  await chooser.setFiles({ name: "ada.archie.zip", mimeType: "application/zip", buffer: adasLibrary });
  await answerReplace(page);
  await expect(ask).toBeVisible({ timeout: 60_000 });
  await ask.getByRole("button", { name: "Skip for now" }).click();
  await expect(ask).toHaveCount(0);

  // The skip is not an answer for good: the next working copy still offers the field, and can go without it.
  await exportCopy.click();
  await surface.locator('[data-export="zip"]').click();
  await expect(name).toBeVisible();
  await saveCopy();
});
