import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import { test, expect, type Page } from "@playwright/test";
import { openLocalArticle } from "./local-article.js";
import { toNarrative, writeSection } from "./narrative-page.js";
import { trackErrors } from "./track-errors.js";

test.setTimeout(60_000); // the first preview pays for the viewer's lazy import and a full site projection

test("Preview opens at this exhibit's narrative, with edits made a moment ago", async ({ page }) => {
  await openLocalArticle(page);
  await toNarrative(page);
  await writeSection(page, "Where the ink begins", "The first stroke is the darkest.");

  const open = page.getByRole("button", { name: "Preview", exact: true });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Preview" });
  await expect(dialog).toBeVisible();
  await expect(page.locator(".canvas-scrim")).toHaveCount(1);

  const reader = dialog.locator("archie-viewer");
  // Lands on THIS exhibit, on its narrative, because it has sections (ADR-0016).
  await expect(reader.getByText("Where the ink begins").first()).toBeVisible({ timeout: 40_000 });
  await expect(reader.getByText("The first stroke is the darkest.").first()).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/preview-first.png` });
  await reader.getByRole("link", { name: "Items", exact: true }).click();
  const lastItem = reader.getByRole("link", { name: /^script/ });
  await lastItem.hover(); // scrolls it into view; fails when the panel cuts the grid off
  await expect(lastItem).toBeInViewport();
  if (process.env.SHOT) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.SHOT}/preview.png` }); }

  // The reader's controls are in its shadow root. keyboard-only.spec.ts goes through them.
  await dialog.getByRole("button", { name: "Close" }).focus();
  await page.keyboard.press("Tab");
  await expect(reader).toBeFocused(); // the page names the reader for what is in it

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
});

test("the preview opens with Prev and Next in view, below a credit line", async ({ page }) => {
  await openLocalArticle(page);
  await page.getByRole("link", { name: /^Items/ }).click();
  await page.getByRole("button", { name: "Details — article" }).click();
  // The credit is under the first section, and its length must not push the steps off the screen.
  const credit = "Beinecke Rare Book and Manuscript Library, Yale University. ".repeat(4).trim();
  await page.getByPlaceholder("Who to credit when this item is shown or shared").fill(credit);
  await page.getByRole("button", { name: "Close" }).click();
  await toNarrative(page);
  for (const title of ["Where the ink begins", "Where the ink ends"]) await writeSection(page, title);
  await page.getByRole("button", { name: "Preview", exact: true }).click();

  const reader = page.locator("archie-viewer");
  const next = reader.getByRole("button", { name: /next/i });
  await expect(next).toBeAttached({ timeout: 40_000 });
  await expect(reader.getByText(credit).first()).toBeInViewport({ ratio: 1 });
  // No scroll and no click came before this: a click would scroll the button into view by itself.
  await expect(next).toBeInViewport({ ratio: 1 });
  await next.click();
  await expect(reader.getByText("Section 2 of 2", { exact: true })).toBeInViewport({ ratio: 1 });
});

test("Preview right after typing in a note shows the new words, and Close works", async ({ page }) => {
  const { pageErrors } = trackErrors(page);
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await openLocalArticle(page);
  await page.getByRole("button", { name: /Whole image/ }).click();
  // The field keeps the focus: the press on Preview is what stores the words, while the preview is made.
  await page.locator(".note-editor-region").getByRole("textbox").first().fill("Typed a moment ago");
  await page.getByRole("button", { name: "Preview", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Preview" }), reader = dialog.locator("archie-viewer");
  await reader.getByRole("link", { name: /article/ }).first().click({ timeout: 40_000 });
  await expect(reader.getByText("Typed a moment ago").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(pageErrors).toEqual([]);
});

test("a link in a note opens its item inside the preview, and a link to another site opens beside Studio", async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await context.route("https://elsewhere.example/**", (route) => route.fulfill({ contentType: "text/html", body: "Elsewhere" }));
  await openLocalArticle(page);
  const [slug, , here] = new URL(page.url()).hash.slice(2).split("/");
  const script = await page.getByRole("navigation", { name: "All items" }).locator("[data-obj-id]").evaluateAll((all, here) => all.map((e) => e.getAttribute("data-obj-id")).find((id) => id !== here), here);
  await page.getByRole("button", { name: /Whole image/ }).click();
  await page.locator(".note-editor-region").getByRole("textbox").first().fill(`First line\nsee [the other one](archie:${slug}/#/o/${script}) and [a site](https://elsewhere.example/)`);
  const studio = page.url();
  await page.getByRole("button", { name: "Preview", exact: true }).click();

  const dialog = page.getByRole("dialog", { name: "Preview" }), reader = dialog.locator("archie-viewer");
  await reader.getByRole("link", { name: /article/ }).first().click({ timeout: 40_000 });
  await reader.locator(".notes-list button", { hasText: "First line" }).click();
  const note = reader.locator(".open-note");
  await expect(note.locator("br")).toHaveCount(1);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/preview-note.png` });
  const [other] = await Promise.all([context.waitForEvent("page"), note.getByRole("link", { name: "a site" }).click()]);
  await expect(other.getByText("Elsewhere")).toBeVisible();
  await other.close();
  await expect(dialog).toBeVisible();
  await note.getByRole("link", { name: "the other one" }).click();
  await expect(note).toHaveCount(0);
  await expect(dialog).toBeVisible();
  expect(page.url()).toBe(studio);
  expect(context.pages()).toHaveLength(1);
});

/** Write a story of two sections, each with its own text, in the exhibit that is open. */
async function writeStory(page: Page): Promise<void> {
  await toNarrative(page);
  for (const [title, prose] of STORY) await writeSection(page, title, prose);
}
const STORY = [
  ["Where the ink begins", "The first stroke is the darkest."],
  ["Where the ink ends", "The last stroke has almost no ink."],
] as const;

for (const size of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
  test(`at ${size.width} px the preview shows each section's title and text, without a scroll`, async ({ page }) => {
    await openLocalArticle(page);
    await writeStory(page);
    await page.setViewportSize(size);
    if (size.width === 390) await page.getByRole("button", { name: "More", exact: true }).click(); // one row on a phone
    await page.getByRole("button", { name: "Preview", exact: true }).click();

    const reader = page.locator("archie-viewer");
    const next = reader.getByRole("button", { name: /next/i });
    await expect(next).toBeInViewport({ ratio: 1, timeout: 40_000 });
    for (const [i, [title, prose]] of STORY.entries()) {
      const open = reader.locator(".sections li.active");
      await expect(open.getByText(title, { exact: true })).toBeInViewport({ ratio: 1 });
      await expect(open.locator(".prose", { hasText: prose })).toBeInViewport({ ratio: 1 });
      if (process.env.SHOT) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.SHOT}/${size.width}-${title}.png` }); }
      if (i < STORY.length - 1) await next.click();
    }
    // The exhibit has most of the window: the words about the preview do not.
    const share = await reader.evaluate((el) => el.getBoundingClientRect().height / window.innerHeight);
    expect(share).toBeGreaterThan(0.6);
  });
}

test("the preview asks for a picture that is on another server, and says so when it cannot be had", async ({ page }) => {
  const picture = await readFile(resolve(process.cwd(), "public/voynich/herbal.jpg"));
  let asked = 0, there = true;
  const server = createServer((_, res) => {
    asked++;
    res.writeHead(there ? 200 : 404, { "content-type": "image/jpeg", "access-control-allow-origin": "*", "cache-control": "no-store" });
    res.end(there ? picture : "");
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    await page.goto("/studio/");
    await page.getByRole("button", { name: /New exhibit/ }).first().click();
    await page.getByText("Start empty", { exact: true }).click();
    await page.locator("#createTitle").fill("Linked");
    await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
    await page.getByRole("button", { name: "Add media" }).first().click();
    await page.getByText("From a link", { exact: true }).click();
    await page.locator("#linkUrl").fill(`http://127.0.0.1:${(server.address() as AddressInfo).port}/leaf.jpg`);
    await page.locator("#linkLabel").fill("leaf");
    await page.locator(".dialog").getByRole("button", { name: "Add to exhibit", exact: true }).click();
    await page.getByRole("button", { name: /^1 leaf\b/ }).click();
    await expect(page.locator(".canvas-plate").first()).toBeVisible({ timeout: 15_000 });

    const reader = page.locator("archie-viewer");
    const preview = async () => {
      asked = 0;
      await page.getByRole("button", { name: "Preview", exact: true }).click();
      await expect(reader.getByRole("heading", { level: 1, name: "leaf" })).toBeVisible({ timeout: 40_000 }); // the one item is open
    };
    // Missing first, in a new page: a browser can show a picture that a page had before without asking for it again.
    await expect(page.getByText(/^Only in this browser/).first()).toBeVisible();
    there = false;
    await page.reload();
    await preview();
    await expect(reader.getByText(/^This image couldn’t be loaded\./)).toBeVisible();
    await expect(reader.getByText(/offline/)).toHaveCount(0);
    expect(asked).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
    await expect(reader).toHaveCount(0);

    there = true;
    await preview();
    const colours = () => reader.locator(".openseadragon-canvas canvas").first().evaluate((c) => {
      const at = c as HTMLCanvasElement, seen = new Set<number>();
      if (!at.width || !at.height) return 0;
      for (const v of new Uint32Array(at.getContext("2d")!.getImageData(0, 0, at.width, at.height).data.buffer)) seen.add(v);
      return seen.size;
    });
    await expect.poll(colours, { message: "the picture is drawn" }).toBeGreaterThan(50);
    expect(asked).toBeGreaterThan(0);
  } finally { server.close(); }
});
