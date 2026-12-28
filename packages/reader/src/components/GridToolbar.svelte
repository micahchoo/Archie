<script lang="ts">
  // The bar above every grid of the viewer: the gallery's cards and images, and the items of an exhibit.
  // One title search, then what the caller puts beside it, then the size of the cards. With a search it
  // stays in reach from any depth of the page.
  import { onMount, tick, type Snippet } from "svelte";
  import { type Density, loadGridDensity, saveGridDensity } from "../grid-density.js";
  import { searchActive } from "../gallery-view.js";
  import Status from "@render/svelte/Status.svelte";

  let { query = $bindable(""), density = $bindable(), search, scroller, opening, children }: {
    query?: string;
    /** The saved choice of this device is read here, and each change is saved. */
    density: Density;
    /** What the search field covers. Without it there is no field. */
    search?: { placeholder: string; label: string } | undefined;
    /** The element that scrolls the grid. */
    scroller?: HTMLElement | undefined;
    /** What the bar says while its controls do not work yet. They keep its size, so that the grid does not move later. */
    opening?: string | undefined;
    children?: Snippet;
  } = $props();

  // No localStorage in the server's render, so the choice is read on mount.
  onMount(() => { density = loadGridDensity(); });
  function setDensity(d: Density) { density = d; saveGridDensity(d); }

  // The bar works from any depth, so what it shows can be replaced far down the page. Start the new set at
  // its first item.
  let bar: HTMLElement;
  export async function showFromStart() {
    await tick();
    const first = bar.nextElementSibling;
    if (!first) return;
    const gap = parseFloat(getComputedStyle(bar).marginBottom);
    const hidden = first.getBoundingClientRect().top - bar.getBoundingClientRect().bottom - gap;
    if (hidden < 0) scroller?.scrollBy(0, hidden);
  }
</script>

<!-- Search is at the far end, or on a phone in the first row, so that the controls that leave during a search do not move it. -->
<div class="toolbar" class:stays={search} class:opening bind:this={bar}>
  {@render children?.()}
  {#if !searchActive(query)}
    <div class="switch density" role="group" aria-label="Grid density">
      <button type="button" class:on={density === "comfortable"} aria-pressed={density === "comfortable"} onclick={() => setDensity("comfortable")}>Comfortable</button>
      <button type="button" class:on={density === "compact"} aria-pressed={density === "compact"} onclick={() => setDensity("compact")}>Compact</button>
    </div>
  {/if}
  {#if search}
    <input class="search" type="search" bind:value={query} oninput={showFromStart} placeholder={search.placeholder} aria-label={search.label} />
  {/if}
  {#if opening}<div class="wait"><Status text={opening} /></div>{/if}
</div>

<style>
  .toolbar {
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-5);
    /* As wide as the page, so that a card under the bar does not show beside it. */
    margin: 0 calc(-1 * var(--page-gutter)) var(--space-5); padding: var(--space-1) var(--page-gutter);
    background: var(--surface-canvas); border-bottom: 1px solid var(--border-canvas);
  }
  /* Not in a very short reader (a phone on its side, a high zoom): there the bar would take the cards' room. */
  @container reader (min-height: 25rem) {
    .stays { position: sticky; top: 0; z-index: 1; }
    /* A focused card is scrolled clear of the bar, never under it. */
    .stays ~ :global(* :is(a, button)) { scroll-margin-top: 8rem; }
  }
  .opening { position: relative; overflow: hidden; }
  .opening > :global(*) { visibility: hidden; }
  .opening > .wait { position: absolute; inset: 0; margin: 0; visibility: visible; }
  .search {
    flex: 0 1 20rem; box-sizing: border-box; min-width: 0; height: var(--control); margin: 2px 0 2px auto; padding: 0 var(--space-3);
    font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-primary);
  }

  /* One height with the field and without, so that nothing moves when a switch comes or goes.
     What the grid shows: the caller's switch is a row of tabs, as in Studio. How large: plain words. */
  .toolbar :global(.switch) { display: inline-flex; align-items: center; gap: var(--space-4); }
  .toolbar :global(.switch button) {
    height: 40px; padding: 0; white-space: nowrap; cursor: pointer; background: none; border: 0; border-block: 2px solid transparent;
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary);
  }
  .toolbar :global(.switch button:is(:hover, .on)) { color: var(--ink-paper-primary); }
  .density .on { font-weight: 600; }
  .toolbar :global(.switch:not(.density)) { gap: var(--space-5); }
  .toolbar :global(.switch:not(.density) button) { font-family: var(--font-heading); font-size: var(--text-note); word-spacing: 0.08em; }
  .toolbar :global(.switch:not(.density) button.on) { border-bottom-color: var(--accent); }

  @container reader (max-width: 600px) {
    .toolbar { justify-content: space-between; column-gap: var(--space-3); padding-top: var(--space-2); }
    .search { order: -1; flex-basis: 100%; }
    .toolbar :global(.switch) { gap: var(--space-2); }
    .toolbar :global(.switch:not(.density)) { gap: var(--space-3); }
  }
</style>
