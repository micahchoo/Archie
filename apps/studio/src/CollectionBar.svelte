<script lang="ts">
  import Icon from "@render/svelte/Icon.svelte";
  import * as icon from "@render/svelte/icons";
/**
 * @surface canvas
 * @composes search-field, sort-field (atmosphere.css), SelectionBar
 * @variants library, items of an exhibit, notes of an exhibit (no main button); selecting
 * @constraint sticky; on a phone only the search and the main button stay
 */
  // The bar above the exhibits of the library, and above the items and the notes of an exhibit. The search stands at the left,
  // after the tabs. The controls that come and go are after it, so they cannot move it.
  import type { Snippet } from "svelte";

  let { search, onsearch, searchLabel, placeholder, count = "", selecting = false, views, tools, main, children }: {
    /** What the search field holds. Undefined: there is nothing to search. */
    search: string | undefined;
    onsearch: (text: string) => void;
    searchLabel: string;
    placeholder: string;
    /** "3 of 120", while a search runs. */
    count?: string | undefined;
    /** Several are being chosen: on a phone the whole bar stays. */
    selecting?: boolean;
    /** Which wall: the tabs at the left. */
    views?: Snippet | undefined;
    /** Sort, view and Select. */
    tools?: Snippet | undefined;
    /** The one filled button. */
    main?: Snippet | undefined;
    /** Rows that belong to the bar: the selection, an import that runs. */
    children?: Snippet | undefined;
  } = $props();

  let bar: HTMLElement;
  let input = $state<HTMLInputElement>();
  export function clear() { onsearch(""); input?.focus(); } // the button that was pressed goes away

  /** The lower edge of the bar in the window: what is above it is covered. */
  export const bottom = () => bar.getBoundingClientRect().bottom;
  /** What is shown was replaced, perhaps far down the page. Go to its first one, or the person is somewhere in the middle of it. */
  export function showFromStart() {
    const first = bar.nextElementSibling;
    if (!first) return;
    const hidden = first.getBoundingClientRect().top - bar.getBoundingClientRect().bottom;
    if (hidden < 0) window.scrollBy(0, hidden);
  }
</script>

<div class="bar" class:selecting class:has-views={views} class:has-tools={tools} class:has-search={search !== undefined} bind:this={bar}>
  <div class="row">
    {#if views}<div class="views">{@render views()}</div>{/if}
    {#if search !== undefined}
      <div class="search-field">
        <label><span class="glass" aria-hidden="true"><Icon of={icon.search} /></span><input dir="auto" type="search" value={search} oninput={(e) => onsearch(e.currentTarget.value)} bind:this={input} {placeholder} aria-label={searchLabel} /></label>
        <span class="count" role="status">{count}</span>
        {#if search}<button type="button" class="clear" onclick={clear} aria-label="Clear search" title="Clear search"><Icon of={icon.close} /></button>{/if}
      </div>
    {/if}
    {#if tools}<div class="tools">{@render tools()}</div>{/if}
    {#if main}<div class="main">{@render main()}</div>{/if}
  </div>
  {@render children?.()}
</div>

<style>
  /* Full-bleed, so nothing shows beside it. A page without padding of its own sets --bar-margin. */
  .bar { --row: 2.5rem; --tool: 2rem; margin: var(--bar-margin, 0 calc(-1 * var(--edge)) var(--space-5)); padding: var(--space-1) var(--edge); background: var(--surface-canvas); border-bottom: 1px solid var(--border-canvas); }
  @media (pointer: coarse) { .bar { --row: 44px; --tool: 44px; } }
  /* Not on a very short screen (a phone on its side, a high zoom): there the bar would take the pictures' room. */
  @media (min-height: 25rem) {
    .bar { position: sticky; top: 0; z-index: 10; }
    /* What gets the focus is scrolled clear of the bar, never under it. On what follows the bar, not as the page's
       scroll-padding: that also counts for the bar's own controls, and each focus there would move the page. */
    .bar ~ :global(* :is(a, button)) { scroll-margin-top: 12rem; }
  }
  .row { display: flex; align-items: center; gap: 0 var(--space-3); flex-wrap: wrap; }
  .row > * { flex: none; }
  .views { display: flex; min-width: 17.5rem; } /* the same in a search, so that nothing beside it moves */
  .views > :global(div) { display: flex; gap: var(--space-5); }
  .views :global(button) { height: var(--row); padding: 3px 0 0; white-space: nowrap; cursor: pointer; font-family: var(--font-heading); font-size: var(--text-note); word-spacing: 0.08em; color: var(--ink-canvas-secondary); background: none; border: 0; border-bottom: 3px solid transparent; transition: color 160ms ease; }
  .views :global(button:hover:not(:disabled)), .views :global(button.on) { color: var(--ink-canvas-primary); }
  .views :global(button.on) { border-bottom-color: var(--accent); }
  @media (forced-colors: active) { .views :global(button) { border-bottom-color: Canvas; } .views :global(button.on) { border-bottom-color: Highlight; } } /* as in ExhibitHeader */
  .tools { display: flex; gap: var(--space-2); }
  .tools :global(:is(select, button)), .search-field, .main :global(button) { box-sizing: border-box; height: var(--tool); }
  .tools :global(button) {
    font-family: var(--font-ui); font-size: var(--text-ui-sm); cursor: pointer; padding: 0 var(--space-3); color: var(--ink-canvas-primary);
    background: var(--surface-canvas-raised); border: 1px solid var(--border-canvas); border-radius: var(--radius-sm);
    transition: color 160ms ease, border-color 160ms ease, background 160ms ease;
  }
  .tools :global(button:hover:not([aria-disabled], :disabled)) { border-color: var(--border-canvas-emphasis); background: var(--surface-canvas-overlay); }
  .tools :global(:is(button.on, button[aria-pressed="true"])) { background: var(--accent-muted); border-color: var(--accent); }
  .tools :global(select.on) { border-color: var(--accent); }
  /* One ring, round the whole field: the one of the input alone lay inside it like a second box. */
  .search-field { flex: 0 1 17rem; min-width: 11.5rem; }
  .search-field:focus-within { outline: 2px solid var(--accent); }
  .search-field input:focus-visible { outline: none; box-shadow: none; }
  .count { flex: none; font-family: var(--font-ui); font-variant-numeric: tabular-nums; font-size: var(--text-ui-xs); color: var(--ink-canvas-secondary); }
  .count:empty { display: none; }
  .main { margin-left: auto; }
  .main :global(button) { cursor: pointer; font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; padding: 0 var(--space-4); white-space: nowrap; background: var(--accent); color: var(--ink-on-accent); border: 0; border-radius: var(--radius-sm); transition: background 160ms ease; }
  .main :global(button:hover:not([aria-disabled])) { background: var(--accent-hover); }
  .bar :global([aria-disabled="true"]) { opacity: 0.45; cursor: default; }

  /* Less wide: the ways to look on one row, search and the main button on the next. */
  @media (max-width: 68rem) {
    .views { order: -2; }
    .tools { order: -1; }
    .search-field { flex: 1 1 calc(100% - 10rem); }
    .search-field, .main { margin-block: var(--space-1); }
  }
  /* "Keep this order" (.keep) stands beside a sort. With the views in the row too, the row is full sooner. */
  @media (max-width: 78rem) {
    .has-views:has(:global(.keep)) {
      .views { order: -2; }
      .tools { order: -1; }
      .search-field { flex: 1 1 calc(100% - 10rem); }
      .search-field, .main { margin-block: var(--space-1); }
    }
  }
  /* A phone, or a narrow window: the views, the arrangement and the search each have a row. The first two scroll away
     and the search stays, with the main button. Keyboard focus in them, or a selection, brings them back. */
  @media (max-width: 49rem) {
    .views, .tools { flex: 1 0 100%; min-width: 0; margin: 0; }
    .tools { gap: var(--space-1); }
    .views + .tools { margin-top: var(--space-1); }
    .tools :global(button) { flex: none; padding: 0 6px; }
    .tools :global(.sort-field) { position: relative; flex: 0 1 auto; min-width: 0; }
    /* Three menus and a button in one row: a smaller arrow than the browser's leaves the room to the words. */
    .tools :global(select) { appearance: none; field-sizing: content; width: 100%; min-width: 0; max-width: none; text-overflow: ellipsis; padding-inline: 5px 1.05rem; font-size: var(--text-ui-xs); }
    .tools :global(.sort-field)::after { content: ""; position: absolute; right: 0.2rem; width: 0.8rem; height: 0.8rem; pointer-events: none; color: var(--ink-canvas-secondary); background: currentColor; mask: var(--icon-chevron-down) center / contain no-repeat; }
    .has-search { padding-bottom: var(--space-1); }
    .has-search.has-views { top: calc(-1 * var(--row) - var(--space-1)); }
    .has-search.has-tools { top: calc(-1 * var(--tool) - var(--space-1)); }
    .has-search.has-views.has-tools { top: calc(-1 * var(--row) - var(--tool) - 2 * var(--space-1)); }
    .has-search:is(.selecting, :has(:is(.views, .tools) :global(:focus-visible))) { top: 0; }
  }
  /* The letters of a list are larger for a finger (atmosphere.css): what has no room for its words goes to a second row. */
  @media (max-width: 49rem) and (pointer: coarse) { .tools { flex-wrap: wrap; } }
</style>
