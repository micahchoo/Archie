<script lang="ts">
  // What was just done, with its Undo, at the foot of the window: the page is long, and the author can be anywhere in it.
  // The live region stays; what it says comes and goes.
  import type { Snippet } from "svelte";
  let { note }: { note?: Snippet | undefined } = $props();
</script>

<div class="undo-line" role="status">{#if note}<div class="undo-card">{@render note()}</div>{/if}</div>
{#if note}<div class="room"></div>{/if}

<style>
  /* What is at the end of the page, or gets the focus, is above the card. */
  .room { flex: none; height: 4rem; }
  :global(html:has(.undo-card)) { scroll-padding-bottom: 6rem; }
  .undo-line { position: fixed; inset: auto var(--space-4) var(--space-4); z-index: 21; display: flex; justify-content: center; pointer-events: none; }
  .undo-card { pointer-events: auto; padding: var(--space-3) var(--space-4); background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-md); box-shadow: var(--shadow-lift-mid); }
</style>
