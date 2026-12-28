<script lang="ts">
  // Scale cue (Archie-93fd): the locator answers WHERE the viewport sits in the image; this answers HOW
  // FAR IN. A readout, not an action. aria-live so a screen-reader user hears it change without it
  // stealing focus.
  import { formatZoomRatio } from "@render/core";

  let { ratio }: { ratio: number } = $props();
</script>

<span class="scale-cue" aria-live="polite">Zoom {formatZoomRatio(ratio)}</span>

<style>
  .scale-cue { font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink-canvas-secondary); }
</style>
