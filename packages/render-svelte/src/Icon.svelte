<script lang="ts">
  // A line icon, as large as the letters beside it. It is a drawing for the eye: the control that has it carries the name.
  import type { IconShape } from "./icons.js";
  let { of, size = "1.15em" }: { of: IconShape; size?: string } = $props();
</script>

<svg class="icon" data-icon={of[0]} viewBox="0 0 24 24" style:width={size} style:height={size} aria-hidden="true"><path d={of[1]} /></svg>

<style>
  .icon { flex: none; vertical-align: -0.2em; fill: none; stroke: currentColor; stroke-width: 1.75; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
</style>
