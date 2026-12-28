<script lang="ts">
  // The exhibit's object overview (Phase-2 Grid layout). The visitor scans the works and
  // chooses one to read (object-led reading, strategy §27). Deliberately a PLAIN thumbnail grid, NOT
  // the Phase-3 "overview-as-canvas" invention (a zoomable canvas-of-objects) — that stays gated.
  // Selecting a card opens its Reader.
  import { onMount, tick } from "svelte";
  import { metadataRows, type AObject, type RightsFields } from "@render/core";
  import Credit from "./Credit.svelte";
  import Facts from "./Facts.svelte";
  import MediaThumbnail from "./MediaThumbnail.svelte";
  import GridToolbar from "./GridToolbar.svelte";
  import { foundItems, MANY_ITEMS } from "../exhibit-nav.js";
  import { searchActive } from "../gallery-view.js";
  import { type Density, densityMetrics } from "../grid-density.js";

  let {
    title,
    summary,
    objects,
    countOf,
    onselect,
    rights,
    query = $bindable(""),
    opened,
    last,
  }: {
    title: string;
    summary?: string;
    objects: AObject[];
    countOf: (objectId: string) => number;
    /** `top`: how far the card is from the top of the scrolling area. */
    onselect: (objectId: string, top: number) => void;
    /** The exhibit-level credit/license (Q5) — shown under the title on this overview. */
    rights?: RightsFields;
    /** The title search. The exhibit keeps it while an item is open. */
    query?: string;
    /** For a visitor who comes back from an item: the card they opened, which goes to the place it had. */
    opened?: { id: string; top: number } | undefined;
    /** And the item they saw last, after Previous and Next. Its card is in view and has the focus. */
    last?: string | undefined;
  } = $props();

  // `metrics` drives the min column width AND the contain-intrinsic-size estimate TOGETHER, so the
  // content-visibility virtualization can't jank.
  let density = $state<Density>("comfortable");
  const metrics = $derived(densityMetrics(density));

  let scroller: HTMLElement | undefined = $state();
  const many = $derived(objects.length > MANY_ITEMS);
  const shown = $derived(foundItems(objects, query));

  const cards: Record<string, HTMLElement | null> = {};
  const topOf = (card: HTMLElement) => card.getBoundingClientRect().top - scroller!.getBoundingClientRect().top;
  /** Not `scrollIntoView`, which also scrolls a page that shows the Viewer in a frame (as in ReadingLegend). */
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
    if (!target) return;
    // By the card, not by a scroll position: a row takes its real height only when it comes into view, so
    // each pass brings rows into view, and the next one corrects for them.
    for (let pass = 0; pass < 3; pass++) {
      const card = opened && cards[opened.id];
      if (card) scroller!.scrollTop += topOf(card) - opened!.top;
      bringIntoView(target);
      if (pass === 0) target.focus({ preventScroll: true });
      await new Promise(requestAnimationFrame);
      if (!scroller) return; // the visitor has already gone on
    }
  });

  // EXHIBIT-level descriptive metadata (Archie-b50f), folded under the credit. Object
  // metadata is deliberately NOT surfaced here: it belongs to the object you opened, and a per-card
  // "Details" affordance would compete with the one job of this surface (choose something to read).
  const exhibitMeta = $derived(metadataRows(rights));
</script>

<main class="overview" bind:this={scroller}>
  <header>
    <p class="eyebrow">Exhibit · {objects.length} {objects.length === 1 ? "item" : "items"}</p>
    <h1>{title}</h1>
    {#if summary}<p class="summary">{summary}</p>{/if}
    <p class="credit-row"><Credit {rights} tone="canvas" /></p>
    <Facts heading="About this exhibit" groups={[{ name: "Exhibit", rows: exhibitMeta }]} />
  </header>

  {#if objects.length === 0}
    <!-- empty state — an exhibit with no objects yet -->
    <p class="empty">Nothing in this exhibit yet.</p>
  {:else}
    <div class="items">
      {#if objects.length > 1}
        <GridToolbar bind:query bind:density {scroller} search={many ? { placeholder: "Search this exhibit…", label: "Search this exhibit by title" } : undefined}>
          {#if many}<span class="found" role="status">{searchActive(query) ? `${shown.length} of ${objects.length} items` : ""}</span>{/if}
        </GridToolbar>
      {/if}
      {#if shown.length === 0}
        <p class="empty">No items match “{query}”.</p>
      {:else}
        <ul class="grid" class:compact={density === "compact"} style:--grid-min={metrics.minCol} style:--grid-intrinsic={metrics.intrinsic}>
          {#each shown as obj (obj.id)}
            {@const notes = countOf(obj.id)}
            <li>
              <button class="object" bind:this={cards[obj.id]} onclick={(e) => onselect(obj.id, topOf(e.currentTarget))}>
                <!-- One designed plate per importable media type (image · video · audio · map). MediaThumbnail
                     prefers the baked raster thumbnail, derives a IIIF-service JPEG, or draws the type's motif. -->
                <MediaThumbnail object={obj} />
                <span class="caption">
                  <span class="label" title={obj.label}>{obj.label}</span>
                  {#if notes > 0}<span class="count">{notes} {notes === 1 ? "note" : "notes"}</span>{/if}
                </span>
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {/if}
</main>

<style>
  /* Cards elevate by warming (surface-shift, no shadows) per system.md depth strategy. */
  .overview { height: 100%; overflow-y: auto; box-sizing: border-box; background: var(--surface-canvas); color: var(--ink-canvas-primary); --page-gutter: var(--space-8); padding: 0 var(--page-gutter) var(--space-12); }
  /* The top space is the header's, not the scroller's: the sticky toolbar would stop below it, with cards above. */
  header { max-width: 60rem; margin: 0 auto var(--space-6); padding-top: var(--space-6); }
  h1 { font-family: var(--font-display); font-weight: 300; font-size: clamp(2rem, 7vw, 3rem); line-height: 1.1; margin: var(--space-2) 0 var(--space-3); color: var(--ink-canvas-primary); text-shadow: var(--shadow-text-haze); }
  .summary { font-family: var(--font-body); font-size: var(--text-lede); line-height: 1.6; color: var(--ink-canvas-secondary); margin: 0; max-width: 48rem; }

  .items { max-width: 60rem; margin: 0 auto; }
  .found { font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary); }

  /* --grid-min / --grid-intrinsic are set per density (Phase 4); the fallbacks are the Comfortable
     defaults (SSR / before onMount reads the preference). */
  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--grid-min, 280px), 1fr)); gap: var(--space-6); }
  /* PERF: skip layout/paint/decode of off-screen plates in a large multi-object overview. The browser
     renders only what's near the viewport; `auto` in contain-intrinsic-size remembers each card's real
     size after first render so scrolling never jumps. Pairs with the plate's loading="lazy". The intrinsic
     estimate tracks density (via --grid-intrinsic) so a Compact grid reserves the shorter card height. */
  .grid > li { content-visibility: auto; contain-intrinsic-size: auto var(--grid-intrinsic, 360px); }

  .object {
    display: flex; flex-direction: column; width: 100%; height: 100%; padding: 0; cursor: pointer; text-align: left;
    background: var(--surface-canvas-raised); color: inherit;
    border: none; border-radius: var(--radius-md); overflow: hidden;
    transition: transform 200ms ease;
  }
  .object:hover { transform: translateY(-3px); }
  /* Inside the card: `content-visibility` clips what is drawn outside it. */
  .object:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }

  /* The plate (image · video poster · audio waveform · map motif) lives in MediaThumbnail — it owns the
     4/3 box, contain/cover, and the type badge; the card just clips it to the corner radius. */
  .caption { display: flex; flex-direction: column; gap: var(--space-1); padding: var(--space-4) var(--space-5) var(--space-5); }
  /* Clamp a long archival title to 2 lines so card heights stay near the contain-intrinsic-size estimate
     and the gallery wall reads even (#14); the full title lives in the title attribute. */
  .label { font-family: var(--font-display); font-size: 1.6rem; font-weight: 400; line-height: 1.15; color: var(--ink-canvas-primary); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .count { font-family: var(--font-mono); font-size: 0.72rem; letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink-canvas-muted); }

  /* Empty state on warm paper */
  .empty { max-width: 60rem; margin: 0 auto; font-family: var(--font-body); font-size: 1.125rem; line-height: 1.6; color: var(--ink-canvas-secondary); padding: var(--space-6); background: var(--surface-canvas-raised); border: none; border-radius: var(--radius-lg); box-shadow: var(--shadow-inset-fog); }

  /* Two Compact columns on a phone: the caption fits its narrower card. */
  @media (max-width: 600px) {
    .grid.compact { gap: var(--space-3); }
    .compact > li { contain-intrinsic-size: auto 200px; }
    .compact .caption { padding: var(--space-3); }
    .compact .label { font-size: 1.1rem; }
  }
</style>
