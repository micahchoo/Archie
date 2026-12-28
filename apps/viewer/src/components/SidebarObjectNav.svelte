<script lang="ts">
  // Sidebar bottom footer: the way UP, pinned to the foot of a reader sidebar for multi-object exhibits.
  // It holds no stepper: the top bar steps the items (ViewerShell), for an image and a recording alike.
  let { onoverview }: { onoverview: () => void } = $props();
</script>

<!-- No landmark: one around a single link is rotor noise, and the breadcrumb's `<nav>` already holds the
     same way up (asserted in e2e/object-nav.spec.ts). -->
<div class="object-nav">
  <!-- "Back to Exhibit" is the LOCKED canonical term for returning to the object overview (system.md
       Archie-dba2 / Archie-2cc1: action-named, not the category-named "All objects") — matches the
       breadcrumb + the Reader's exhibit-back so one phrase means "go up a level" everywhere. -->
  <button type="button" class="overview" onclick={onoverview}>
    <span class="mark" aria-hidden="true">▦</span>Back to Exhibit
  </button>
</div>

<style>
  /* Pinned to the foot of the (scrolling) sidebar via sticky — content scrolls UNDER it, so the nav is
     always reachable without scrolling to the end. Negative margins bleed it full-width across the
     aside's padding and flush to its bottom edge; the paper fill + hairline rule set it off from the
     list above (the sibling of the list's own warm-paper cards). */
  .object-nav {
    position: sticky; bottom: 0; z-index: 1;
    margin: var(--space-5) calc(-1 * var(--space-5)) calc(-1 * var(--space-6));
    padding: var(--space-3) var(--space-5) var(--space-4);
    background: var(--surface-paper);
    border-top: 1px solid var(--border-canvas);
  }
  .overview {
    display: inline-flex; align-items: center; gap: var(--space-2);
    background: none; border: none; padding: var(--space-1) 0; cursor: pointer;
    font-family: var(--font-ui), monospace; font-size: var(--text-ui-xs); font-weight: 500;
    letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-paper-secondary);
    transition: color 160ms ease;
  }
  .overview:hover { color: var(--accent-2); }
  .overview .mark { font-size: 0.95rem; line-height: 1; color: var(--ink-paper-muted); transition: color 160ms ease; }
  .overview:hover .mark { color: var(--accent-2); }
</style>
