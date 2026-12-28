import { readFileSync } from "node:fs";
import { test, expect, type Page } from "@playwright/test";
import { forkExample } from "./fork-example.js";
import { expectStored } from "./stored-text.js";
import { answerReplace } from "./replace-answer.js";

// THE HOME CARD (Q-15) — the return visit, driven.
//
// The claim: once a library has a home, opening Publish states where it lives and offers ONE button,
// rather than re-posing the destination question. And "Change where this publishes…" genuinely
// disowns the home rather than merely navigating away from it.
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
  return page.getByRole("dialog", { name: "Publish" });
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

test("Change where this publishes… disowns the home and returns to the destination question", async ({ page }) => {
  // A record from before Q-15 has no timestamp. Its absence shows as nothing, never as "never published".
  const dialog = await openPublishOnAFork(page, null);
  await expect(dialog.locator('[data-action="publish-changes"]')).toBeVisible();
  await expect(dialog.locator(`[data-home-url="${HOME_URL}"]`)).toHaveText(HOME_URL);
  await expect(dialog.locator("[data-last-published]")).toHaveCount(0);
  await expect(dialog.getByText(/never/i)).toHaveCount(0);

  await dialog.locator('[data-action="change-home"]').click();

  // The setup flow is back, with its rows.
  await expect(dialog.getByRole("heading", { name: /where should this library live/i })).toBeVisible();
  await expect(dialog.locator("[data-destination]")).toHaveCount(3);
  await expect(dialog.locator('[data-action="publish-changes"]')).toHaveCount(0);

  // DISOWNED, not merely navigated past. The store is the thing that decides which surface the NEXT
  // visit gets, so a version of this that only flipped a component flag would look identical here and
  // spring back to the sheet on reopen — which is what this assertion catches.
  expect(await homesStored(page), "the home must be cleared from storage, not just skipped in the UI").toEqual([]);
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
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: "Open a library…" }).click()]);
  await chooser.setFiles({ name: "copy.archie.zip", mimeType: "application/zip", buffer: copy });
  await answerReplace(page);
  await expect(page.getByText(/Living in .*copy\.archie\.zip/)).toBeVisible({ timeout: 60_000 });

  await page.goto("/studio/#/voynich-rosettes-copy/o/ex-voynich.o9"); // only the hash changes, so the page stays
  await openPublish(page);
  await expect(dialog.getByRole("heading", { name: /where should this library live/i })).toBeVisible();
  await expect(dialog.locator("[data-home-url]")).toHaveCount(0);
  await expect.poll(() => homesStored(page)).toEqual([]);
});

test("the token form comes back with the repository and branch of the last publish, and never with the token", async ({ page }) => {
  // GitHub, answered here: an empty branch that accepts everything.
  const pushed: string[] = [];
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request(), sha = "c".repeat(40);
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "GET") return route.fulfill({ status: 404, headers, json: {} });
    if (request.url().endsWith("/git/trees")) pushed.push(request.postData()!);
    return route.fulfill({ status: 201, headers, json: { sha, html_url: "https://github.com/e2e-tester/rosettes/commit/1" } });
  });
  await page.addInitScript((key) => localStorage.setItem(key, "E2E Tester"), IDENTITY_KEY);
  await forkExample(page);
  await expectStored(page, "voynich-rosettes-copy");

  const openForm = async () => {
    const dialog = await openPublish(page);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveCount(1);
    await dialog.getByRole("button", { name: /^Publish/ }).click();
    await dialog.getByRole("button", { name: /I already use GitHub/ }).click();
    return dialog;
  };
  let dialog = await openForm();
  await expect(dialog.getByLabel("Repository")).toHaveValue("");
  await dialog.getByLabel("Owner").fill("e2e-tester");
  await dialog.getByLabel("Repository").fill("rosettes");
  await dialog.getByLabel("Branch").fill("docs-site");
  await dialog.getByLabel(/Access token/).fill("not-a-real-token");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(dialog.getByText("Published to GitHub Pages.")).toBeVisible({ timeout: 60_000 });
  expect(pushed.join()).toContain(`${HOME_URL}voynich-rosettes-copy/manifest.json`);

  await page.reload();
  dialog = await openForm();
  await expect(dialog.getByLabel("Owner")).toHaveValue("e2e-tester");
  await expect(dialog.getByLabel("Repository")).toHaveValue("rosettes");
  await expect(dialog.getByLabel("Branch")).toHaveValue("docs-site"); // a publish replaces all that is on it
  await expect(dialog.getByLabel(/Access token/)).toHaveValue("");
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("not-a-real-token");

  // The browser's Back closes the dialog without its own Close, and forgets a token that was typed.
  await page.goto("/studio/#/");
  await page.goto("/studio/#/voynich-rosettes-copy");
  await expect(page.getByRole("button", { name: "Exhibits" })).toBeVisible();
  dialog = await openForm();
  await dialog.getByLabel(/Access token/).fill("not-a-real-token");
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  dialog = await openForm();
  await expect(dialog.getByLabel("Repository")).toHaveValue("rosettes");
  await expect(dialog.getByLabel(/Access token/)).toHaveValue("");
});
