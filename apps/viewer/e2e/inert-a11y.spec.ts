import { test, expect, type Page } from "@playwright/test";
import { goOffline } from "./offline.js";

// Archie-9838 — `Reader.svelte`'s collapsed notes rail is `inert`, and the comment beside it claimed
// that removes it from the ACCESSIBILITY TREE as well as from tab order. The tab-order half was
// confirmed; the a11y-tree half did not reproduce under Playwright's `getByRole`, which still returned
// the note entry and still showed its text in the ARIA snapshot.
//
// THE INSTRUMENT WAS THE SUSPECT, and it should have been. `getByRole` and `toMatchAriaSnapshot` are
// Playwright's OWN accessibility model — a re-implementation over the DOM, not a read of the browser's
// computed tree. It does not model `inert`. The right instrument is Chromium's own computation, which
// is reachable over CDP as `Accessibility.getFullAXTree`; that is the same tree the browser hands to a
// screen reader, and the same one DevTools' Accessibility pane displays.
//
// This suite is what makes the comment in `Reader.svelte` a measured claim instead of an assumed one.
// It asserts the state of the rail's own subtree in the REAL tree, in both rail states, so a future
// change to the collapse mechanism (or a Chromium change) fails here rather than silently costing a
// screen-reader user a phantom panel.
//
// Do NOT "fix" a failure here by weakening the assertion to whatever the tooling reports. The claim is
// a user guarantee: a panel the sighted reader has collapsed must not be readable by anyone else. If
// the tree says otherwise, the hiding mechanism is what changes.

const RAIL = ".reader > aside";
const DIVIDER_COLLAPSE = ".resize-divider[aria-label='Resize notes'] button.collapse";

async function openReader(page: Page) {
  await goOffline(page);
  await page.goto("./#/voynich");
  await page.locator("button.object").first().click();
  await expect(page.locator(".reader main")).toBeVisible();
  await expect(page.locator(RAIL)).toBeVisible();
}

/**
 * Chromium's OWN accessibility tree for the page, flattened. `Accessibility.getFullAXTree` returns
 * every node the browser computed, each carrying `ignored` — which is how the browser says "this is
 * not exposed to assistive technology". A node being PRESENT in this list is not the same as it being
 * exposed; `ignored` is the property that matters, and it is precisely the distinction Playwright's
 * `getByRole` cannot make.
 */
async function axNodes(page: Page): Promise<Array<{ role: string; name: string; ignored: boolean }>> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Accessibility.enable");
  const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as unknown as {
    nodes: Array<{
      ignored?: boolean;
      role?: { value?: string };
      name?: { value?: string };
    }>;
  };
  await cdp.detach();
  return nodes.map((n) => ({
    role: String(n.role?.value ?? ""),
    name: String(n.name?.value ?? ""),
    ignored: n.ignored === true,
  }));
}

/** The rail's own content, identified by the accessible name its note list carries. */
const NOTE_LIST_NAME = "Notes on this item";

test.describe("Archie-9838 · the collapsed notes rail leaves the accessibility tree", () => {
  test("COLLAPSED: the rail's note list leaves Chromium's own tree, and the tab order", async ({ page }) => {
    // The rail collapses to `width: 0; overflow: hidden`, so its children keep layout boxes and report
    // `isVisible() === true`. `inert` is the ONLY thing doing the hiding — which is why this has to be
    // measured rather than assumed.
    await openReader(page);
    const exposedLists = async () => (await axNodes(page)).filter((n) => n.name === NOTE_LIST_NAME && !n.ignored).length;
    // The control: without it, "not in the tree" would also be true of a renamed list or an empty fixture.
    expect(await exposedLists(), "the open rail's note list is not exposed").toBeGreaterThan(0);

    await page.locator(DIVIDER_COLLAPSE).click();
    await expect(page.locator(RAIL)).toHaveClass(/collapsed/);
    await expect(page.locator(RAIL)).toHaveAttribute("inert", /.*/);

    const exposed = await exposedLists();
    expect(
      exposed,
      `the collapsed rail's note list is still EXPOSED in Chromium's accessibility tree ` +
        `(${exposed} node(s)). A screen-reader user can read a panel the sighted reader has ` +
        `collapsed, with no visual counterpart and no way to reach it by tab. If this fails, the fix is ` +
        `a hiding mechanism that measurably works (\`display: none\` is proven on this page — see ` +
        `Reader.svelte's \`.note-slot\`), not a weaker comment.`,
    ).toBe(0);
    const focus = await page.evaluate((sel) => {
      const btn = document.querySelector<HTMLElement>(`${sel} button`);
      btn?.focus();
      return { found: !!btn, moved: !!btn && document.activeElement === btn };
    }, RAIL);
    expect(focus, "a button in the collapsed rail must exist and must refuse focus").toEqual({ found: true, moved: false });
  });
});
