<script lang="ts">
  // Scale cue (Archie-93fd): the locator answers WHERE the viewport sits in the image; this answers HOW
  // FAR IN. A readout, not an action. aria-live so a screen-reader user hears it change without it
  // stealing focus.
  import { formatZoomRatio } from "@render/svelte";

  let { ratio }: { ratio: number } = $props();
</script>

<span class="scale-cue" aria-live="polite"><span class="sc-label">Zoom</span> {formatZoomRatio(ratio)}</span>

<style>
  /* Deliberately the quietest thing in the canvas chrome: no card, shadow or border, just muted mono
     text, easy to read past. */
  .scale-cue {
    padding: var(--space-1) var(--space-2);
    font-family: var(--font-mono), monospace; font-size: 0.72rem; letter-spacing: 0.02em;
    color: var(--ink-canvas-muted);
    background: var(--surface-canvas-raised); border-radius: var(--radius-sm);
    pointer-events: none; /* a readout, not a control */
  }
  .scale-cue .sc-label {
    font-family: var(--font-ui), sans-serif; font-size: 0.65rem; font-weight: 500;
    letter-spacing: 0.18em; text-transform: uppercase; margin-right: 2px;
  }
</style>
