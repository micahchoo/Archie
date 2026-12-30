<script lang="ts">
/**
 * @surface canvas
 * @composed-by SelectionBar of the library and of the items of an exhibit
 * @variants the form; a button that first shows the order that can be changed
 */
  // Move what is chosen to a position by its number: the way over a long distance, and the way by touch and by keys
  // (WCAG 2.2, 2.5.7).
  import { tick } from "svelte";
  let { count, off = "", onshoworder, onmove }: {
    count: number;
    /** Why nothing can move now. */
    off?: string;
    /** The list is sorted: show the order that visitors get, where a position means something. */
    onshoworder?: (() => void) | undefined;
    onmove: (place: number) => void;
  } = $props();

  let place = $state<number | null>(null);
  let input = $state<HTMLInputElement>();
  function move(e: SubmitEvent) {
    e.preventDefault();
    if (!place || off) return;
    onmove(place);
    place = null;
  }
  async function show() { onshoworder?.(); await tick(); input?.focus(); }
</script>

{#if onshoworder}
  <button type="button" data-one-press onclick={show} title="Shows the order that visitors get, and then you give the position">Move to position…</button>
{:else}
  <form onsubmit={move}>
    <label><span class="to">Move to position</span><span class="to-short" aria-hidden="true">Position</span> <input type="number" min="1" max={count} bind:value={place} bind:this={input} disabled={!!off} title={off || undefined} /> <span class="to">of {count}</span></label>
    <button type="submit" disabled={!!off || !place} title={off || undefined}>Move</button>
  </form>
{/if}

<style>
  form { position: relative; display: inline-flex; align-items: center; gap: var(--space-2); font-family: var(--font-ui); font-size: var(--text-ui-sm); }
  label { white-space: nowrap; }
  input { box-sizing: border-box; width: 4.5rem; height: 2rem; padding: 0 var(--space-2); font: inherit; font-variant-numeric: tabular-nums; color: var(--ink-canvas-primary); background: var(--surface-canvas-raised); border: 1px solid var(--border-control); border-radius: var(--radius-sm); }
  .to-short { display: none; }
  @media (max-width: 49rem) {
    form { gap: var(--space-1); }
    input { width: 2.9rem; padding: 0 var(--space-1); }
    /* All acts in one row. The button next to it says the rest. */
    .to { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    .to-short { display: inline; }
  }
</style>
