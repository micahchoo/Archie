<script lang="ts">
  import { useViewerAddress } from "../viewer-address-context.js";
  const address = useViewerAddress();
  // The Library Gallery (UX-Q7) — rendered FROM exhibits.json at runtime, PLUS an
  // all-images wall from the baked image index (ADR-0023 / Phase 3.3). One surface, two views (Exhibit
  // cards / all-images wall), one search box that filters BOTH corpora by title. Cards link via the hash
  // router (#/<slug>); wall images link to the object in its exhibit (#/<slug>/o/<id>) — the shell handles
  // navigation, no page reload. The wall only appears when the image index loaded (older trees: cards only).
  import { onMount, tick } from "svelte";
  import type { ExhibitsJson, ImageIndex } from "@render/core";
  import { isLiveSlug, publishedAssetUrl } from "../published.js";
  import { hasWall, filterByTitle, listedExhibits, unlistedSlugSet, searchActive, coverFallbacks, galleryStart, savedOnlyHere, type GalleryPlace } from "../gallery-view.js";
  import { type Density, loadGridDensity, saveGridDensity, densityMetrics } from "../grid-density.js";
  import Credit from "./Credit.svelte";

  let { gallery, imageIndex = null, place = $bindable(galleryStart()), scroller }: {
    gallery: ExhibitsJson;
    imageIndex?: ImageIndex | null;
    /** Kept by the shell, so that a visitor who comes back from an exhibit is where they left. */
    place?: GalleryPlace;
    /** The shell's element that scrolls this gallery. */
    scroller?: HTMLElement | undefined;
  } = $props();

  // The public hall lists only LISTED exhibits (Archie-77b2) — an unlisted card is reachable by direct
  // URL but absent here. `hidden` also drops unlisted exhibits' tiles from the all-images wall below.
  const cards = $derived(listedExhibits([...gallery.exhibits].sort((a, b) => a.order - b.order)));
  const hidden = $derived(unlistedSlugSet(gallery.exhibits));
  const title = $derived(gallery.library.title ?? "Gallery");
  const wall = $derived(hasWall(imageIndex));
  const titles = $derived(new Map(cards.map((ex) => [ex.slug, ex.title])));
  // Said once for the gallery. A card is marked only where it differs from most of the others.
  const saved = $derived(savedOnlyHere(cards.map((ex) => ex.slug), isLiveSlug));

  let summaryElement: HTMLParagraphElement | undefined = $state();
  let summaryOverflows = $state(false);
  $effect(() => {
    const element = summaryElement;
    if (!element || !gallery.library.summary) return;
    const measure = () => {
      const lineHeight = Number.parseFloat(getComputedStyle(element).lineHeight);
      summaryOverflows = element.scrollHeight > lineHeight * 2 + 1;
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  });
  // The wall can vanish on a live refresh (index goes null) — never leave the view stranded there.
  $effect(() => { if (!wall && place.view === "wall") place.view = "exhibits"; });

  // V6 — the lens browses, the search finds everything (Studio's Archie-2308 rule, ported). While a query
  // is live BOTH corpora are filtered and BOTH result groups render, whatever the lens says; the lens hides,
  // because there is nothing left for it to govern. Before this the lens silently scoped the search and only
  // the placeholder said so, so typing before noticing searched the wrong corpus and an empty result read as
  // "this library doesn't have it".
  const searching = $derived(searchActive(place.query));
  const shownCards = $derived(filterByTitle(cards, place.query));
  const shownImages = $derived(imageIndex ? filterByTitle(imageIndex.images.filter((e) => !hidden.has(e.exhibitSlug)), place.query) : []);

  // Density (Phase 4, reused): a 2-step per-device preference, the same one for the cards, the wall and
  // the objects of an exhibit.
  let density = $state<Density>("comfortable");
  let main: HTMLElement;
  onMount(async () => {
    density = loadGridDensity();
    await tick(); // the density sets the height of the page, and with it what a scroll position means
    if (!scroller) return;
    scroller.scrollTop = place.scrollTop;
    if (place.opened) main.querySelector<HTMLElement>(`a[href="${CSS.escape(place.opened)}"]`)?.focus({ preventScroll: true });
  });
  const remember = (e: MouseEvent & { currentTarget: HTMLAnchorElement }) => { place.opened = e.currentTarget.getAttribute("href"); };
  const minCol = $derived(densityMetrics(density).minCol);
  function setDensity(d: Density) { density = d; saveGridDensity(d); }

  // The toolbar works from any depth, so what it shows can be replaced far down the page. Start the new set
  // at its first item.
  let toolbar: HTMLElement | undefined = $state();
  async function showFromStart() {
    await tick();
    const first = toolbar?.nextElementSibling;
    if (!toolbar || !first) return;
    const gap = parseFloat(getComputedStyle(toolbar).marginBottom);
    const hidden = first.getBoundingClientRect().top - toolbar.getBoundingClientRect().bottom - gap;
    if (hidden < 0) scroller?.scrollBy(0, hidden);
  }
  function setView(view: GalleryPlace["view"]) { place.view = view; void showFromStart(); }

  // Broken-cover fallback (#10): a CSS background-image can't fire onerror, so a 404'd cover was a dead
  // rectangle on the front door — render an <img> and fall back to the exhibit's name on a quiet wash.
  let failed = $state(new Set<string>());
  function markFailed(key: string) { failed.add(key); failed = new Set(failed); }

  // V7 — an exhibit with no explicit cover used to render as its title on a blank wash; in the seeded
  // library that was the FIRST card, top-left. Studio has always borrowed the first object's thumbnail
  // (gallery-data.ts `coverOf`); this is the same move off the baked index, which is emitted in
  // library→reading order so "first" is the exhibit's opening object. Tracked under a `fb:` key so a
  // borrowed cover that 404s falls through to the title rather than re-arming the explicit one.
  const covers = $derived(coverFallbacks(imageIndex));
  function coverSrcOf(ex: { slug: string; cover?: string }): { src: string; key: string } | null {
    const declared = publishedAssetUrl(ex.cover); // tree-relative refs need the serving base (V7)
    if (declared && !failed.has(ex.slug)) return { src: declared, key: ex.slug };
    const borrowed = publishedAssetUrl(covers.get(ex.slug));
    const key = `fb:${ex.slug}`;
    if (borrowed && !failed.has(key)) return { src: borrowed, key };
    return null;
  }
</script>

<main class="gallery" bind:this={main}>
  <header class="intro">
    <p class="eyebrow">Gallery · {cards.length} {cards.length === 1 ? "exhibit" : "exhibits"}</p>
    <h1>{title}</h1>
    {#if gallery.library.summary}
      <p bind:this={summaryElement} id="gallery-summary" class="blurb" class:expanded={place.summaryExpanded}>{gallery.library.summary}</p>
      {#if summaryOverflows}
        <button class="summary-toggle text-link" type="button" aria-expanded={place.summaryExpanded}
          aria-controls="gallery-summary" onclick={() => (place.summaryExpanded = !place.summaryExpanded)}>
          {place.summaryExpanded ? "Show less" : "Read more"}
        </button>
      {/if}
    {/if}
    <p class="credit-row"><Credit rights={gallery.library} tone="paper" /></p>
    {#if saved.sentence}<p class="saved">{saved.sentence}</p>{/if}
  </header>

  {#if cards.length > 0}
    <!-- Search is first, so that the controls that leave during a search do not move it. -->
    <div class="toolbar" bind:this={toolbar}>
      <!-- One name for one corpus: the box searches the whole library, so it says so and never swaps
           meaning underneath the reader. -->
      <input class="search" type="search" bind:value={place.query} oninput={showFromStart}
        placeholder={wall ? "Search this library…" : "Search exhibits…"}
        aria-label={wall ? "Search this library by title" : "Search exhibits by title"} />
      <!-- The lens governs BROWSING only, so it hides while a search is live (V6). -->
      {#if !searching}
        {#if wall}
          <div class="views" role="group" aria-label="Gallery view">
            <button type="button" class:on={place.view === "exhibits"} aria-pressed={place.view === "exhibits"} onclick={() => setView("exhibits")}>Exhibits</button>
            <button type="button" class:on={place.view === "wall"} aria-pressed={place.view === "wall"} onclick={() => setView("wall")}>All images</button>
          </div>
        {/if}
        <div class="density" role="group" aria-label="Grid density">
          <button type="button" class:on={density === "comfortable"} aria-pressed={density === "comfortable"} onclick={() => setDensity("comfortable")}>Comfortable</button>
          <button type="button" class:on={density === "compact"} aria-pressed={density === "compact"} onclick={() => setDensity("compact")}>Compact</button>
        </div>
      {/if}
    </div>
  {/if}

  {#if cards.length === 0}
    <p class="empty">No exhibits published yet.</p>
  {:else if searching}
    <!-- SEARCH MODE (V6): both corpora, both groups, whatever the lens was set to. Counted headings so
         "nothing here" is distinguishable from "nothing anywhere" without switching views to find out. -->
    <div class="results">
      <h2 class="group-head">Exhibits ({shownCards.length})</h2>
      {#if shownCards.length === 0}
        <p class="empty">No exhibits match “{place.query}”.</p>
      {:else}
        {@render cardGrid(shownCards)}
      {/if}
      {#if wall}
        <h2 class="group-head">Images ({shownImages.length})</h2>
        {#if shownImages.length === 0}
          <p class="empty">No images match “{place.query}”.</p>
        {:else}
          {@render wallGrid(shownImages)}
        {/if}
      {/if}
    </div>
  {:else if place.view === "exhibits"}
    {@render cardGrid(shownCards)}
  {:else}
    <!-- All-images wall: one entry per Object from the baked index; a click opens the Object in its
         Exhibit (#/<slug>/o/<id>). -->
    {@render wallGrid(shownImages)}
  {/if}
</main>

<!-- The two result grids as snippets so search mode and browse mode render the SAME markup — the groups
     are a different arrangement of one gallery, not a second gallery. -->
{#snippet cardGrid(items: typeof shownCards)}
  <ul class="grid" class:compact={density === "compact"} style:--grid-min={minCol}>
    {#each items as ex (ex.slug)}
      {@const c = coverSrcOf(ex)}
      <li>
        <a class="card" href={address({ view: "exhibit", slug: ex.slug })} onclick={remember}>
          {#if c}
            <img class="cover" src={c.src} alt="" loading="lazy" decoding="async" onerror={() => markFailed(c.key)} />
          {:else}
            <span class="cover cover-fallback">{ex.title}</span>
          {/if}
          <span class="caption">
            <span class="c-title">{ex.title} {#if saved.marked.has(ex.slug)}<span class="mark">{isLiveSlug(ex.slug) ? "This browser" : "On this site"}</span>{/if}</span>
            {#if ex.description}<span class="desc">{ex.description}</span>{/if}
          </span>
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet wallGrid(items: typeof shownImages)}
  <ul class="grid" class:compact={density === "compact"} style:--grid-min={minCol}>
    {#each items as img (`${img.exhibitSlug}/${img.objectId}`)}
      {@const exhibit = titles.get(img.exhibitSlug) ?? ""}
      <li>
        <a class="tile" href={address({ view: "exhibit", slug: img.exhibitSlug, objectId: img.objectId })} title={`${img.title || "Untitled"} — ${exhibit}`} onclick={remember}>
          <span class="plate">
            {#if img.thumbnail && !failed.has(`${img.exhibitSlug}/${img.objectId}`)}
              <img src={publishedAssetUrl(img.thumbnail)} alt="" loading="lazy" decoding="async" onerror={() => markFailed(`${img.exhibitSlug}/${img.objectId}`)} />
            {:else}
              No preview
            {/if}
          </span>
          <span class="t-title">{img.title || "Untitled"}</span>
          <span class="t-exhibit">{exhibit}</span>
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

<style>
  /* Gallery wall — warm, lamplit; cards float as invitations (system.md §Exhibit Gallery). */
  .gallery { max-width: 1040px; margin: 0 auto; padding: var(--space-12) var(--space-6); }
  .intro { margin-bottom: var(--space-8); max-width: 40rem; }
  .intro h1 { font-family: var(--font-display); font-weight: 300; font-size: 3rem; line-height: 1.1; margin: var(--space-2) 0 var(--space-3); color: var(--ink-paper-primary); text-shadow: var(--shadow-text-haze); }
  .blurb { font-family: var(--font-body); font-size: 1.25rem; line-height: 1.6; color: var(--ink-paper-secondary); margin: 0; }
  .credit-row { margin: var(--space-3) 0 0; }
  .saved { margin: var(--space-3) 0 0; font-family: var(--font-body); font-size: var(--text-note); color: var(--ink-paper-secondary); }
  .summary-toggle { display: none; }

  /* Toolbar — quiet: one search field, a view toggle, a density switch. In reach from any depth of the page. */
  .toolbar {
    display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-3);
    margin-bottom: var(--space-4); padding: var(--space-2); background: var(--surface-paper); border-radius: 0 0 var(--radius-md) var(--radius-md);
  }
  /* Not on a very short screen (a phone on its side, a high zoom): there the bar would take the cards' room. */
  @media (min-height: 25rem) {
    .toolbar { position: sticky; top: 0; z-index: 1; }
    /* A focused link is scrolled clear of the toolbar, never under it. */
    .card, .tile { scroll-margin-top: 8rem; }
  }
  .views, .density { display: inline-flex; border-radius: var(--radius-sm); overflow: hidden; }
  .views button, .density button {
    background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary);
    border: none; padding: var(--space-2) var(--space-4); cursor: pointer;
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-xs); font-weight: 500;
    letter-spacing: 0.1em; text-transform: uppercase; transition: color 160ms ease, background 160ms ease;
  }
  .views button:hover, .density button:hover { color: var(--accent-2); }
  /* Selected state, quiet (V21's sibling): ink weight + an emphasis hairline instead of an accent fill,
     so the segmented controls don't out-shout the library title. One idiom across both grids. */
  .views button.on, .density button.on {
    background: var(--surface-canvas); color: var(--ink-paper-primary); font-weight: 600;
    box-shadow: inset 0 0 0 1px var(--border-paper-emphasis);
  }
  .views button.on:hover, .density button.on:hover { color: var(--ink-paper-primary); }
  .search {
    flex: 1 1 12rem; max-width: 22rem; margin-right: auto;
    font-family: var(--font-body); font-size: 1rem; color: var(--ink-paper-primary);
    padding: var(--space-2) var(--space-3); background: var(--surface-canvas-raised);
    border: none; border-radius: var(--radius-sm); box-shadow: var(--shadow-inset-fog);
  }
  .search::placeholder { color: var(--ink-paper-secondary); }

  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--grid-min, 280px), 1fr)); gap: var(--space-6); }
  .card { display: flex; flex-direction: column; height: 100%; box-sizing: border-box; text-decoration: none; background: var(--surface-canvas-raised); border: none; border-radius: var(--radius-md); overflow: hidden; transition: transform 200ms ease; }
  .card:hover { transform: translateY(-3px); }
  /* Group headings in search mode — same quiet uppercase rubric as Studio's LibraryHome results. */
  .group-head { margin: 0 0 var(--space-4); font-family: var(--font-ui), sans-serif; font-size: 0.8125rem; font-weight: 600; letter-spacing: 0.14em; text-transform: uppercase; color: var(--ink-paper-secondary); }
  .results .group-head:not(:first-child) { margin-top: var(--space-8); }

  .cover { display: block; width: 100%; aspect-ratio: 3 / 2; object-fit: cover; background-color: var(--surface-canvas); }
  .cover-fallback { display: flex; align-items: center; justify-content: center; padding: var(--space-5); box-sizing: border-box; text-align: center; font-family: var(--font-display); font-size: 1.5rem; font-weight: 400; line-height: 1.15; color: var(--ink-canvas-secondary); }
  .caption { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4) var(--space-5) var(--space-5); }
  .c-title { font-family: var(--font-display); font-size: 1.6rem; font-weight: 400; line-height: 1.15; color: var(--ink-paper-primary); }
  .mark {
    display: inline-block; vertical-align: middle; padding: 1px var(--space-2);
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-xs); font-weight: 600; letter-spacing: 0.16em; text-transform: uppercase;
    color: var(--accent); background: var(--accent-muted); border: none; border-radius: var(--radius-sm);
  }
  .desc { font-family: var(--font-body); font-size: 1.0625rem; line-height: 1.6; color: var(--ink-paper-secondary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
  .compact .caption { gap: var(--space-1); padding: var(--space-3) var(--space-3) var(--space-4); }
  .compact .c-title { font-size: 1.2rem; }
  .compact .desc { font-size: var(--text-note); line-height: 1.4; }

  /* All-images wall: one plate shape, as on an exhibit's objects, so that the captions line up and a tile's
     height does not depend on its picture: the kept scroll position stays true before a picture loads. */
  .tile { display: flex; flex-direction: column; text-decoration: none; background: var(--surface-canvas-raised); border-radius: var(--radius-md); overflow: hidden; padding-bottom: var(--space-3); transition: transform 200ms ease; }
  .tile:hover { transform: translateY(-3px); }
  .plate { display: flex; align-items: center; justify-content: center; aspect-ratio: 4 / 3; margin-bottom: var(--space-2); overflow: hidden; background: var(--surface-canvas); font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm); color: var(--ink-paper-muted); }
  .plate img { display: block; width: 100%; height: 100%; object-fit: contain; }
  .t-title, .t-exhibit { padding: 0 var(--space-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .t-title { font-family: var(--font-display); font-size: 1rem; line-height: 1.3; color: var(--ink-paper-primary); }
  .t-exhibit { font-family: var(--font-body); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-paper-secondary); }

  .empty { font-family: var(--font-body); font-size: 1.25rem; line-height: 1.6; color: var(--ink-paper-secondary); padding: var(--space-8); background: var(--surface-canvas-raised); border: none; border-radius: var(--radius-lg); box-shadow: var(--shadow-inset-fog); }

  @media (max-width: 600px) {
    .gallery { padding: var(--space-6) var(--space-4); }
    .intro { margin-bottom: var(--space-5); }
    .intro h1 { font-size: 2.25rem; }
    .blurb { font-size: 1rem; line-height: 1.5; }
    .blurb:not(.expanded) { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
    .summary-toggle { display: inline-block; margin-top: var(--space-1); padding: var(--space-2) 0; }
    /* The toolbar takes the page's full width: search on one row, the two switches on the next. */
    .toolbar { margin-inline: calc(-1 * var(--space-4)); padding-inline: var(--space-4); border-radius: 0; justify-content: space-between; }
    .search { flex-basis: 100%; max-width: none; }
    .views button, .density button { padding-inline: var(--space-2); letter-spacing: 0.03em; }
    .grid { gap: var(--space-3); }
    .cover { aspect-ratio: 16 / 9; }
    .compact .c-title { font-size: 1.05rem; }
  }
</style>
