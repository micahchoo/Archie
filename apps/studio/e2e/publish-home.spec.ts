import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { forkExample } from "./fork-example.js";
import { expectStored } from "./stored-text.js";
import { answerReplace } from "./replace-answer.js";
import { libraryMenu } from "./exhibit-pages.js";

// THE HOME CARD (Q-15) — the return visit, driven.
//
// The claim: once a library has a home, opening Publish states where it lives and offers ONE button,
// rather than re-posing the destination question. And "Change where this publishes…" keeps
// that home until a publish to another place is done. For a token, see publish-github.spec.ts.
//
// Driven rather than unit-tested because every one of those is prop WIRING and routing, which
// svelte-check is structurally blind to (.claude/rules/two-typescript-compilers.md) and which the
// studio suite has no mount harness for.

const IDENTITY_KEY = "archie.displayName.v1";
// The key that `deploy/remembered.ts` wrote until each library had its own. The start gives it to the library
// that is stored. Hard-coded rather than imported: this file runs in Node against a built app, and a drifted
// key must show up as a RED test here, not as a silent skip.
const OLD_HOME_KEY = "archie:deploy:archie-studio-library";
const HOME_URL = "https://e2e-tester.github.io/rosettes/";

test.setTimeout(90_000);

const openPublish = async (page: Page) => {
  await page.locator(".publish-signal").click();
  return page.getByRole("dialog");
};

/** Open Publish on a fork that was published by an older Archie. */
async function openPublishOnAFork(page: Page, publishedAt: number | null) {
  await page.addInitScript((key) => localStorage.setItem(key, "E2E Tester"), IDENTITY_KEY);
  await forkExample(page);
  await expectStored(page, "voynich-rosettes-copy");
  await page.evaluate(([key, url, stamp]) => localStorage.setItem(key as string, JSON.stringify({
    target: { owner: "e2e-tester", repo: "rosettes", branch: "gh-pages" }, url,
    ...(stamp === null ? {} : { publishedAt: stamp }),
  })), [OLD_HOME_KEY, HOME_URL, publishedAt] as const);
  await page.reload();
  return openPublish(page);
}
const homesStored = (page: Page) => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("archie:deploy:")));

test("a library with a home opens on the sheet, not on the destination question", async ({ page }) => {
  const dialog = await openPublishOnAFork(page, Date.now() - 2 * 24 * 60 * 60 * 1000); // two days ago

  // The sheet, addressed by its primary action rather than by prose.
  await expect(dialog.locator('[data-action="publish-changes"]')).toBeVisible();
  await expect(dialog.getByRole("heading", { name: /publish your changes/i })).toBeVisible();

  // It STATES the home instead of asking for one. The negative half is the load-bearing one: a sheet
  // that also drew the destination rows would leave the redesign a no-op and this test would pass on
  // the positive assertions alone.
  await expect(dialog.locator(`[data-home-url="${HOME_URL}"]`)).toHaveText(HOME_URL);
  await expect(dialog.locator("[data-destination]")).toHaveCount(0);

  // And it says when, in the author's terms.
  await expect(dialog.locator("[data-last-published]")).toContainText(/2 days ago/i);
});

test("Change where this publishes… keeps the site until a publish to another place is done", async ({ page }) => {
  await page.addInitScript(() => { (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true }); });
  // A record from before Q-15 has no timestamp. Its absence shows as nothing, never as "never published".
  const dialog = await openPublishOnAFork(page, null);
  const home = dialog.locator(`[data-home-url="${HOME_URL}"]`);
  await expect(home).toHaveText(HOME_URL);
  await expect(dialog.locator("[data-last-published]")).toHaveCount(0);
  await expect(dialog.getByText(/never/i)).toHaveCount(0);

  // A look at the other places costs nothing.
  await dialog.locator('[data-action="change-home"]').click();
  await expect(dialog.getByRole("heading", { name: "Where should your website be?" })).toBeVisible();
  await expect(dialog.locator("[data-destination]")).toHaveCount(3);
  await dialog.getByRole("button", { name: "Back" }).click();
  await expect(home).toBeVisible();
  await page.keyboard.press("Escape");
  await openPublish(page);
  await expect(home).toBeVisible();

  await dialog.locator('[data-action="change-home"]').click();
  await dialog.getByRole("radio", { name: /A folder on this computer/ }).check();
  await dialog.getByRole("button", { name: "Choose a folder…" }).click();
  await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 60_000 });
  expect(await homesStored(page)).toEqual([]);
  const manifest = await page.evaluate(async () => {
    const site = await (await navigator.storage.getDirectory()).getDirectoryHandle("site-out");
    const exhibit = await site.getDirectoryHandle("voynich-rosettes-copy");
    return (await (await exhibit.getFileHandle("manifest.json")).getFile()).text();
  });
  expect(manifest, "the folder says that it is the site it replaces").not.toContain(HOME_URL);

  await dialog.getByRole("button", { name: "Done" }).click();
  await openPublish(page);
  await expect(dialog.getByRole("radio", { name: /A folder on this computer/ })).toBeChecked();
});

test("a library opened from a file is asked where it should live, not offered the site of the last one", async ({ page }) => {
  await page.addInitScript(() => { delete (window as any).showDirectoryPicker; delete (window as any).showSaveFilePicker; }); // Open and Save use a file
  const dialog = await openPublishOnAFork(page, null);
  await expect(dialog.locator(`[data-home-url="${HOME_URL}"]`)).toBeVisible();
  await page.keyboard.press("Escape");

  // A copy of the same library, as another person would open it.
  await page.keyboard.press("Control+s");
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 60_000 }),
    page.getByRole("dialog", { name: "Save your library" }).getByRole("button", { name: "Save", exact: true }).click(),
  ]);
  const copy = readFileSync(await download.path());
  await page.goto("/studio/#/");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), libraryMenu(page, "Open a library file…")]);
  await chooser.setFiles({ name: "copy.archie.zip", mimeType: "application/zip", buffer: copy });
  await answerReplace(page);
  await expect(page.getByText(/Saved · .*copy\.archie\.zip/)).toBeVisible({ timeout: 60_000 });

  await page.goto("/studio/#/voynich-rosettes-copy/o/ex-voynich.o9"); // only the hash changes, so the page stays
  await openPublish(page);
  await expect(dialog.getByRole("heading", { name: "What do you want to do?" })).toBeVisible();
  await expect(dialog.locator("[data-home-url]")).toHaveCount(0);
  await expect.poll(() => homesStored(page)).toEqual([]);
});

test("a website that stops half-way in its folder, after Escape closed the window, says so on the page", async ({ page }) => {
  await page.addInitScript(() => {
    (window as any).showDirectoryPicker = async () => {
      const held = new Promise<void>((go) => { (window as any).go = go; }), make = FileSystemFileHandle.prototype.createWritable;
      FileSystemFileHandle.prototype.createWritable = async function (...options) {
        if (this.name !== "manifest.json") return make.apply(this, options);
        await held;
        throw new Error("The disk was taken out.");
      };
      return (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true });
    };
  });
  const dialog = await openPublishOnAFork(page, null);
  await dialog.locator('[data-action="change-home"]').click();
  await dialog.getByRole("radio", { name: /A folder on this computer/ }).check();
  await dialog.getByRole("button", { name: "Choose a folder…" }).click();
  await expect(dialog.getByRole("heading", { name: "Writing your website…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => typeof (window as any).go)).toBe("function");
  await page.evaluate(() => (window as any).go());
  await expect(page.getByText(/^Archie couldn't finish your website\. .+/)).toBeVisible({ timeout: 60_000 });
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: "That didn't work." })).toBeVisible();
  expect(await homesStored(page), "the old site is still the home").not.toEqual([]);
});
