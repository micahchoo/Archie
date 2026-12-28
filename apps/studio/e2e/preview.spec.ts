import { test, expect } from "@playwright/test";
import { openPlaces } from "./exhibit-pages.js";
import { forkExample } from "./fork-example.js";

// "Preview as reader" gate (archie-ux Q-6). This spec exists for a failure mode NO static gate here
// can see, documented in .claude/rules/two-typescript-compilers.md: a prop can be present in a
// component's $props() TYPE annotation and absent from the destructuring pattern beside it, and then
// `{#if thatProp}` silently renders nothing while svelte-check reports 0 errors / 0 warnings. That is
// exactly the shape of this feature — an optional `previewtree` prop gating an optional control — so
// the only thing that can catch a regression is driving the real app and asserting the control exists.
//
// It also covers the wiring vitest structurally cannot: the reader's files, which a
// published site gets, being served by Vite and loaded late, the custom element upgrading, and previewTree's tree surviving the element's
// ADR-0020 marker check. All three are green-in-unit and could still be broken in the browser.
//
// Fixture (apps/studio/src/seed-data.ts): "The Rosettes", slug `voynich-rosettes`, single object `o9`.
//
// The walk FORKS the example first, and that is load-bearing rather than incidental setup. Every
// seeded exhibit carries `seedVersion` (seed-data.ts:65-84), and `buildFullLibrary` excludes templates
// — so a fresh profile has NOTHING publishable, and the chooser now refuses outright
// (publish-empty.spec.ts is that path). This spec previously drove the preview in exactly that state
// and rendered an EMPTY gallery: it asserted the heading, which the shell paints whether or not any
// exhibit made it in, so it passed while previewing nothing. "Keep a copy" (App.svelte `keepCopy`)
// strips `seedVersion`, which is what gives the projection a card to carry — hence the card assertion
// below, which the old shape could not have made.

// 60s: this walk pays a cost a unit test never does: a FULL site projection of the seeded library.
test.setTimeout(60_000);

test("preview renders the reader inside the Publish surface", async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
  page.on("pageerror", (e) => consoleErrors.push(String(e)));

  await forkExample(page);
  await openPlaces(page);

  // THE assertion this spec exists for: the control renders at all. An unbound prop makes this fail
  // while every static gate stays green.
  const preview = page.getByRole("button", { name: /preview as reader/i });
  await expect(preview).toBeVisible();
  await preview.click();

  // The element upgrades (lazy import resolved + customElements.define ran) and reaches its gallery
  // view — i.e. previewTree's tree passed validateArchieMarker and openFilesystem read its index.
  const host = page.locator("archie-viewer");
  await expect(host).toBeAttached({ timeout: 40_000 });
  await expect(page.locator(".stage.busy")).toHaveCount(0, { timeout: 40_000 });
  await expect(page.locator(".stage .err")).toHaveCount(0);
  // The card is what tells "previewing the library" from "previewing nothing": the heading is there in both.
  await expect(host.locator("a.card")).toHaveCount(1);
  await expect(host.locator("a.card")).toContainText(/rosettes \(copy\)/i);

  // Back returns to the chooser rather than closing the surface (the nested-flow contract).
  await page.getByRole("button", { name: /← back/i }).click();
  await expect(preview).toBeVisible();

  expect(consoleErrors, "preview must not log console errors").toEqual([]);
});
