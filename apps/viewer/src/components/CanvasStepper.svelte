<script lang="ts">
  // The canvas chrome's previous / position / next control (Archie-01a6), shared by both readers. The
  // image reader steps objects and the narrative steps sections; the noun is data. The host decides
  // whether there is anything to step.
  import { navPosition, navRegionName, navStepName } from "../product-copy.js";

  let { unit, index, total, prevLabel, nextLabel, onstep }: {
    unit: "object" | "section";
    index: number;
    total: number;
    /** What each arrow leads to. Undefined at an end, where the arrow is disabled. */
    prevLabel: string | undefined;
    nextLabel: string | undefined;
    onstep: (delta: -1 | 1) => void;
  } = $props();
</script>

<nav class="canvas-nav" aria-label={navRegionName(unit)}>
  <button type="button" class="cn-step" disabled={index <= 0}
    onclick={() => onstep(-1)}
    aria-label={navStepName(unit, "prev", prevLabel)}
    title={navStepName(unit, "prev", prevLabel)}><span aria-hidden="true">‹</span></button>
  <span class="cn-pos">{navPosition(index, total, unit)}</span>
  <button type="button" class="cn-step" disabled={index >= total - 1}
    onclick={() => onstep(1)}
    aria-label={navStepName(unit, "next", nextLabel)}
    title={navStepName(unit, "next", nextLabel)}><span aria-hidden="true">›</span></button>
</nav>

<style>
  /* A quiet canvas pill in the same warm-paper-over-dark language as the narrative's "All items" escape.
     Louder than the readout beside it (it is an action, not a cue) and quieter than the image. Tabular
     numerals so stepping never reflows the row, and amber (--accent-2) hover keeps the rationed emerald
     for the focal signal. */
  .canvas-nav {
    display: inline-flex; align-items: center; gap: var(--space-2);
    padding: var(--space-1) var(--space-2);
    background: var(--surface-canvas-raised); border-radius: var(--radius-md);
  }
  .cn-step {
    display: inline-flex; align-items: center; justify-content: center;
    min-width: 28px; min-height: 28px; /* a real touch target, not a glyph's ink box (Fitts) */
    background: none; border: none; padding: 0; cursor: pointer;
    font-size: 1.05rem; line-height: 1; color: var(--ink-canvas-secondary);
    border-radius: var(--radius-sm); transition: color 160ms ease;
  }
  .cn-step:hover:not(:disabled) { color: var(--accent-2); }
  .cn-step:disabled { opacity: 0.32; cursor: default; }
  .cn-step:focus-visible { outline: 2px solid var(--accent-2); outline-offset: 1px; }
  .cn-pos {
    font-family: var(--font-ui), sans-serif; font-variant-numeric: tabular-nums;
    font-size: var(--text-ui-sm); letter-spacing: 0.04em; color: var(--ink-canvas-secondary);
    white-space: nowrap;
  }
</style>
