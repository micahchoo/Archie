<script lang="ts">
  // During a drag: where the thing lands, and its new position beside the pointer.
  import type { OrderDrag } from "./order-drag.svelte.js";
  let { drag, place }: { drag: OrderDrag | null; place: string } = $props();
</script>

{#if drag}
  <div class="drop-mark" aria-hidden="true" style:left="{drag.mark.left}px" style:top="{drag.mark.top}px" style:width="{drag.mark.width}px" style:height="{drag.mark.height}px"></div>
  <div class="drag-label" aria-hidden="true" style:left="{drag.x + 14}px" style:top="{drag.y + 14}px">{place}</div>
{/if}

<style>
  .drop-mark { position: fixed; z-index: 11; pointer-events: none; background: var(--accent); border-radius: var(--radius); }
  .drag-label { position: fixed; z-index: 30; pointer-events: none; padding: var(--space-1) var(--space-3); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink-on-accent); background: var(--accent); border-radius: var(--radius-sm); }
</style>
