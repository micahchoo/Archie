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

<!-- Search is first, so that the controls that leave during a search do not move it. -->
<div class="toolbar" class:stays={search} class:opening bind:this={bar}>
  {#if search}
    <input class="search" type="search" bind:value={query} oninput={showFromStart} placeholder={search.placeholder} aria-label={search.label} />
  {/if}
  {@render children?.()}
  {#if !searchActive(query)}
    <div class="switch density" role="group" aria-label="Grid density">
      <button type="button" class:on={density === "comfortable"} aria-pressed={density === "comfortable"} onclick={() => setDensity("comfortable")}>Comfortable</button>
      <button type="button" class:on={density === "compact"} aria-pressed={density === "compact"} onclick={() => setDensity("compact")}>Compact</button>
    </div>
  {/if}
  {#if opening}<div class="wait"><Status text={opening} /></div>{/if}
</div>

<style>
  .toolbar {
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3);
    /* Wider than the grid by its own padding, so that the field and the cards have one left edge. */
    margin: 0 calc(-1 * var(--space-2)) var(--space-4); padding: var(--space-2); background: var(--surface-paper); border-radius: 0 0 var(--radius-md) var(--radius-md);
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
    flex: 1 1 12rem; max-width: 22rem;
    font-family: var(--font-body); font-size: 1rem; color: var(--ink-paper-primary);
    padding: var(--space-2) var(--space-3); background: var(--surface-canvas-raised);
    border: none; border-radius: var(--radius-sm); box-shadow: var(--shadow-inset-fog);
  }
  .search::placeholder { color: var(--ink-paper-secondary); }

  /* A segmented switch. The caller's own switches have the same look. */
  .toolbar :global(.switch) { display: inline-flex; border-radius: var(--radius-sm); overflow: hidden; }
  .toolbar :global(.switch button) {
    background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary);
    border: none; padding: var(--space-2) var(--space-4); cursor: pointer;
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-xs); font-weight: 500;
    letter-spacing: 0.1em; text-transform: uppercase; transition: color 160ms ease, background 160ms ease;
  }
  .toolbar :global(.switch button:hover) { color: var(--accent-2); }
  /* V21: selected is ink weight and a hairline, not an accent fill. The accent is for the focal signal
     (system.md), and a display setting must not be louder than the title. */
  .toolbar :global(.switch button.on) {
    background: var(--surface-canvas); color: var(--ink-paper-primary); font-weight: 600;
    box-shadow: inset 0 0 0 1px var(--border-paper-emphasis);
  }

  /* The switches are at the far end, away from the field and what it found. */
  @container reader (min-width: 601px) { .toolbar :global(:not(.switch) + .switch) { margin-left: auto; } }

  @container reader (max-width: 600px) {
    /* The bar takes the page's full width: search on one row, the rest on the next. */
    .toolbar { margin-inline: calc(-1 * var(--page-gutter)); padding-inline: var(--page-gutter); border-radius: 0; justify-content: space-between; }
    .search { flex-basis: 100%; max-width: none; }
    .toolbar :global(.switch button) { padding-inline: var(--space-2); letter-spacing: 0.03em; }
  }
</style>
