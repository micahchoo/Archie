<script lang="ts">
  // The exhibit's object overview (Phase-2 Grid layout). The visitor scans the works and
  // chooses one to read (object-led reading, strategy §27). Deliberately a PLAIN thumbnail grid, NOT
  // the Phase-3 "overview-as-canvas" invention (a zoomable canvas-of-objects) — that stays gated.
  // Selecting a card opens its Reader.
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import { onMount, tick } from "svelte";
  import { arrive } from "../lib/focus.js";
  import { inPlace } from "../lib/in-place.js";
  import { useReader } from "../reader.svelte.js";
  import { whereFound, type AObject, type RightsFields } from "@render/core";
  import Credit from "./Credit.svelte";
  import LinkedText from "./LinkedText.svelte";
  import ItemName from "./ItemName.svelte";
  import MediaThumbnail from "./MediaThumbnail.svelte";
  import GridToolbar from "./GridToolbar.svelte";
  import { foundItems, MANY_ITEMS, searchItems, wordsOf } from "../exhibit-nav.js";
  import { searchActive } from "../gallery-view.js";
  import { type Density, densityMetrics } from "../grid-density.js";

  let {
    arriving = false,
    title,
    summary,
    objects,
    countOf,
    hrefOf,
    onselect,
    rights,
    query = $bindable(""),
    opened,
    last,
    top,
  }: {
    arriving?: boolean;
    title: string;
    summary?: string;
    objects: AObject[];
    countOf: (objectId: string) => number;
    hrefOf: (objectId: string) => string;
    /** `top`: how far the card is from the top of the scrolling area. */
    onselect: (objectId: string, top: number) => void;
    /** The exhibit-level credit/license (Q5) — shown under the title on this overview. */
    rights?: RightsFields;
    /** The search. The exhibit keeps it while an item is open. */
    query?: string;
    /** For a visitor who comes back from an item: the card they opened, which goes to the place it had. */
    opened?: { id: string; top: number } | undefined;
    /** And the item they saw last, after Previous and Next. Its card is in view and has the focus. */
    last?: string | undefined;
    /** For a visitor who comes back from another page of the exhibit: how far the grid was scrolled. */
    top?: number | undefined;
  } = $props();

  const { natural } = useReader();

  // `metrics` drives the min column width AND the contain-intrinsic-size estimate TOGETHER, so the
  // content-visibility virtualization can't jank.
  let density = $state<Density>("comfortable");
  const metrics = $derived(densityMetrics(density));

  let scroller: HTMLElement | undefined = $state();
  export const scrolled = (): number => scroller?.scrollTop ?? 0;
  const many = $derived(objects.length > MANY_ITEMS);
  const shown = $derived(foundItems(objects, query));

  const cards: Record<string, HTMLElement | null> = {};
  const topOf = (card: HTMLElement) => card.getBoundingClientRect().top - scroller!.getBoundingClientRect().top;
  /** Not `scrollIntoView`, which also scrolls a page that shows the Viewer in a frame. */
  function bringIntoView(card: HTMLElement) {
    const above = topOf(card) - parseFloat(getComputedStyle(card).scrollMarginTop); // clear of the toolbar
    const below = topOf(card) + card.offsetHeight - scroller!.clientHeight;
    if (above < 0) scroller!.scrollTop += above;
    else if (below > 0) scroller!.scrollTop += Math.min(above, below);
  }
  onMount(async () => {
    await tick(); // the density, read by the toolbar, sets the height of the rows
    // The strip shows the whole exhibit, so the last item can be outside the search and have no card.
    const target = (last && cards[last]) || (opened && cards[opened.id]);
    for (let pass = 0; !target && top && pass < 3; pass++) { // more than once, for the reason below
      scroller!.scrollTop = top;
      await new Promise(requestAnimationFrame);
      if (!scroller) return;
    }
    if (!target) return;
    // By the card, not by a scroll position: a row takes its real height only when it comes into view, so
    // each pass brings rows into view, and the next one corrects for them.
    for (let pass = 0; pass < 3; pass++) {
      const card = opened && cards[opened.id];
      if (card) scroller!.scrollTop += topOf(card) - opened!.top;
      bringIntoView(target);
      // Not in the first pass: a card that gets the focus before it was drawn stays blank in WebKit when it loses the focus,
      // because WebKit then does not note that the card is on the screen (content-visibility, seen in WebKitGTK 2.52.6).
      if (pass === 1) target.focus({ preventScroll: true });
      await new Promise(requestAnimationFrame);
      if (!scroller) return; // the visitor has already gone on
    }
  });
</script>

<main class="overview" bind:this={scroller} use:natural>
  <header>
    <h1 dir="auto" use:arrive={arriving && !last && !opened}>{title}</h1>
    {#if summary}<p class="summary" dir="auto"><LinkedText text={summary} /></p>{/if}
    <p class="credit-row"><Credit {rights} tone="canvas" /></p>
  </header>

  {#if objects.length === 0}
    <!-- empty state — an exhibit with no objects yet -->
    <p class="empty">Nothing in this exhibit yet.</p>
  {:else}
    <div class="items">
      {#if objects.length > 1}
        <GridToolbar bind:query bind:density {scroller} search={many ? { placeholder: "Search items", label: "Search items" } : undefined}>
          {#if many}<span class="found" role="status">{searchActive(query) ? `${shown.length} of ${objects.length} items` : ""}</span>{/if}
        </GridToolbar>
      {/if}
      {#if many}<CloseMatches search={searchItems(objects, query)} {query} texts={objects.map(wordsOf)} count={(q) => foundItems(objects, q).length} ontry={(q) => (query = q)} />{/if}
      {#if shown.length === 0}
        <p class="empty">No items match “{query}”.</p>
      {:else}
        <ul class="grid" class:compact={density === "compact"} style:--grid-min={metrics.minCol} style:--grid-intrinsic={metrics.intrinsic}>
          {#each shown as obj (obj.id)}
            {@const notes = countOf(obj.id)}
            {@const where = many ? whereFound(obj, query) : null}
            <li>
              <a class="object" href={hrefOf(obj.id)} bind:this={cards[obj.id]} onclick={inPlace((e) => onselect(obj.id, topOf(e.currentTarget)))}>
                <!-- One designed plate per importable media type (image · video · audio · map). MediaThumbnail
                     prefers the baked raster thumbnail, derives a IIIF-service JPEG, or draws the type's motif. -->
                <MediaThumbnail object={obj} />
                <span class="caption">
                  <ItemName name={obj.label} />
                  {#if where}<span class="where" dir="auto">{where}</span>{/if}
                  {#if notes > 0}<span class="count">{notes} {notes === 1 ? "note" : "notes"}</span>{/if}
                </span>
              </a>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</main>

<style>
  .overview { height: 100%; overflow-y: auto; box-sizing: border-box; background: var(--surface-canvas); color: var(--ink-canvas-primary); --page-gutter: var(--space-8); padding: 0 var(--page-gutter) var(--space-12); }
  /* The top space is the header's, not the scroller's: the sticky toolbar would stop below it, with cards above. */
  header { max-width: 60rem; margin: 0 auto var(--space-6); padding-top: var(--space-6); }
  h1 { font-family: var(--font-title); font-weight: 400; font-size: var(--text-title); line-height: 1.15; margin: 0 0 var(--space-2); overflow-wrap: anywhere; }
  .summary { white-space: pre-line; font-family: var(--font-reading); font-size: var(--text-lede); line-height: 1.6; color: var(--ink-canvas-secondary); margin: 0; max-width: 48rem; }

  .items { max-width: 60rem; margin: 0 auto; }
  .found { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }

  /* --grid-min / --grid-intrinsic are set per density (Phase 4); the fallbacks are the Comfortable
     defaults (SSR / before onMount reads the preference). */
  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--grid-min, 280px), 1fr)); gap: var(--space-6); }
  /* PERF: skip layout/paint/decode of off-screen plates in a large multi-object overview. The browser
     renders only what's near the viewport; `auto` in contain-intrinsic-size remembers each card's real
     size after first render so scrolling never jumps. Pairs with the plate's loading="lazy". The intrinsic
     estimate tracks density (via --grid-intrinsic) so a Compact grid reserves the shorter card height. */
  .grid > li { content-visibility: auto; contain-intrinsic-size: auto var(--grid-intrinsic, 270px); }

  .object {
    display: flex; flex-direction: column; height: 100%; text-decoration: none; color: inherit; border-radius: var(--radius);
  }
  .object:hover :global(.name) { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  /* Inside the card: `content-visibility` clips what is drawn outside it. */
  .object:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }

  /* The plate (image · video poster · audio waveform · map motif) lives in MediaThumbnail — it owns the
     4/3 box, contain/cover, and the type badge; the card adds the name. */
  .caption { display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-2) 2px var(--space-1); }
  .where { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-canvas-secondary); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .count { font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }

  .empty { max-width: 60rem; margin: 0 auto; font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); line-height: 1.6; color: var(--ink-canvas-secondary); padding: var(--space-6) 0; }

  @container reader (max-width: 600px) {
    .overview { --page-gutter: var(--space-4); }
    h1 { font-size: 1.75rem; }
    .grid.compact { gap: var(--space-3); }
  }
  @media print {
    .overview { height: auto; overflow: visible; }
    .items > :global(.toolbar) { display: none; }
    .grid > li { content-visibility: visible; break-inside: avoid; }
  }
</style>
