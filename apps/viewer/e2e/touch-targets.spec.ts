import { test, expect, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-cf4a — the measurable half of the touch pass: TAP TARGET SIZE, on the surface an
// institutional visitor is most likely to meet on a phone.
//
// WCAG 2.2 SC 2.5.8 Target Size (Minimum) is Level AA and requires 24x24 CSS px, with named
// exceptions. Two of those exceptions matter here, and only INLINE is honoured below:
//
//   · SPACING — the SC passes an undersized target if a 24px-diameter circle centred on it overlaps
//     no other target's circle. That is not implemented here: this measures the element's own box, so
//     an undersized but well-spaced control still fails.
//   · INLINE — a link inside a sentence is exempt, because you cannot enlarge it without breaking
//     the text. Anchors inside a paragraph are excluded on that basis.
//
// This does NOT cover the ticket's design half — long-press vs drag semantics, popover anchoring on
// small viewports, hover-discovery on canvas marks. Those need a real device and a decision, not an
// assertion. They are named in the ticket and stay open.

const PHONE = { width: 390, height: 844 }; // iPhone 12/13/14 CSS viewport — the common small case
const MIN = 24;

/** Every visible interactive element, with its box and whether it sits inline in prose. */
async function targets(page: Page) {
  return page.evaluate(() => {
    const sel = 'button, a[href], input:not([type="hidden"]), select, textarea, [role="button"], [role="tab"], [tabindex]:not([tabindex="-1"])';
    const out: { tag: string; label: string; w: number; h: number; inline: boolean }[] = [];
    for (const el of Array.from(document.querySelectorAll(sel))) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || cs.pointerEvents === "none") continue;
      // The SC 2.5.8 "inline" exception: a control laid out inside a run of text.
      const inline = el.tagName === "A" && !!el.closest("p, li, .note-body, .prose");
      out.push({
        tag: el.tagName.toLowerCase(),
        label: (el.getAttribute("aria-label") ?? el.textContent ?? "").trim().slice(0, 40) || el.className.toString().slice(0, 40),
        w: r.width,
        h: r.height,
        inline,
      });
    }
    return out;
  });
}

/**
 * Fails on targets whose own box is under 24px in either axis, minus the inline exception. The
 * spacing exception is not implemented, so this is stricter than SC 2.5.8.
 */
async function expectNoUndersized(page: Page) {
  const bad = (await targets(page)).filter((t) => !t.inline && (t.w < MIN || t.h < MIN));
  expect(bad, `undersized: ${bad.map((b) => `${b.tag}"${b.label}" ${Math.round(b.w)}x${Math.round(b.h)}`).join(" · ")}`).toEqual([]);
}

test.describe("touch targets on a phone viewport (Archie-cf4a, WCAG 2.2 SC 2.5.8)", () => {
  // hasTouch/isMobile so the browser reports `pointer: coarse` — this is a TOUCH test, and controls
  // that widen only for a finger (the resize divider) must be measured as a finger would meet them.
  test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

  test("the gallery's controls are all at least 24x24", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/");
    await expect(page.locator("body")).toBeVisible();
    await expectNoUndersized(page);
  });

  test("an exhibit grid's controls are all at least 24x24", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich");
    await expect(page.locator("button.object").first()).toBeVisible();
    await expectNoUndersized(page);
  });

  test("the reader's chrome is all at least 24x24", async ({ page }) => {
    await goOffline(page);
    await page.goto("./#/voynich");
    await page.locator("button.object").first().click();
    await expect(page.locator(".reader")).toBeVisible();
    await expectNoUndersized(page);
  });
});
