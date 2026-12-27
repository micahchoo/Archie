import { test, expect } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-c405 / UX-AUDIT-viewer-leaving V107/V108/V110 — what a reader without JavaScript, and what a
// crawler, actually receives.
//
// This is the spec that most needs BUILT output. The static shell is emitted from an
// `import.meta.glob` inside `getStaticPaths`; two earlier attempts used runtime fs reads and silently
// produced EMPTY object lists while the build stayed green. Nothing but measuring the shipped HTML
// caught it, which is exactly what this does.

test.describe("the page a crawler gets", () => {
  test("the gallery HTML does not preload exhibit-only styles", async ({ request }) => {
    const res = await request.get("./");
    expect(res.status()).toBe(200);
    const html = await res.text();

    expect(html).not.toMatch(/href="[^"]*(?:ExhibitView|Reader|NarrativeReader|MediaPlayer|note-surface)[^"]*\.css/);
    for (const selector of ["archie-canvas-wrap", "finder-scrim", "cite-scrim", "wall-scrim"]) {
      expect(html).not.toContain(selector);
    }
  });

  test.describe("with JavaScript off", () => {
    test.use({ javaScriptEnabled: false });

    test("the gallery is useful before the client app runs", async ({ page }) => {
      const res = await page.goto("./");
      expect(res?.status()).toBe(200);

      const shell = page.locator("#static-gallery");
      await expect(shell).toBeVisible();
      await expect(shell.locator("h1")).not.toBeEmpty();
      expect(await shell.getByRole("link").count()).toBeGreaterThan(1);
      expect((await shell.innerText()).length).toBeGreaterThan(150);
    });

    for (const slug of ["voynich", "voynich-reading"]) {
      test(`${slug} has a readable body, not an empty island (V107)`, async ({ page }) => {
        const res = await page.goto(`./${slug}/`);
        expect(res?.status()).toBe(200);

        const shell = page.locator("#static-exhibit");
        await expect(shell).toBeVisible();
        await expect(shell.locator("h1")).not.toBeEmpty();

        // The exhibit's items, by name — the substantive claim. An earlier build emitted the heading
        // and an EMPTY list, and looked fine to anything counting elements rather than reading them.
        const items = shell.locator("li");
        expect(await items.count()).toBeGreaterThan(1);
        await expect(items.first()).not.toBeEmpty();

        // A body worth indexing, not a placeholder sentence.
        expect((await shell.innerText()).length).toBeGreaterThan(300);

        // V108: say plainly that the interactive version needs JS, rather than leaving a dead frame.
        await expect(page.locator("noscript")).toHaveCount(1);
      });
    }
  });

  test("the shell yields to the app once it hydrates", async ({ page }) => {
    // The shell is scaffolding for crawlers and no-JS readers; leaving it under a hydrated island
    // would double every heading for everyone else.
    await goOffline(page);
    await page.goto("./voynich/");
    await expect(page.locator("button.object").first()).toBeVisible();
    await expect(page.locator("#static-exhibit")).toHaveCount(0);
    await page.goto("./");
    await expect(page.getByRole("heading", { name: "Archie Library", exact: true })).toBeVisible();
    await expect(page.locator("a.card").first()).toBeVisible();
    await expect(page.locator("#static-gallery")).toHaveCount(0);
  });
});
