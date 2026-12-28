<script lang="ts">
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import { useReader } from "../reader.svelte.js";
  const reader = useReader();
  const { address, natural, library: { isLiveSlug, publishedAssetUrl } } = reader;
  const summaryId = $props.id();
  // The Library Gallery (UX-Q7) — rendered FROM exhibits.json at runtime, PLUS an
  // all-images wall from the baked image index (ADR-0023 / Phase 3.3). One surface, two views (Exhibit
  // cards / all-images wall), one search box that filters BOTH corpora by title. Cards link via the hash
  // router (#/<slug>); wall images link to the object in its exhibit (#/<slug>/o/<id>) — the shell handles
  // navigation, no page reload. The wall only appears when the image index loaded (older trees: cards only).
  import { onMount, tick } from "svelte";
  import type { ExhibitsJson, ImageIndex } from "@render/core";
  import { hasWall, filterByTitle, searchTitles, listedExhibits, unlistedSlugSet, searchActive, coverFallbacks, galleryStart, savedOnlyHere, hallOrder, type GalleryPlace } from "../gallery-view.js";
  import { type Density, densityMetrics } from "../grid-density.js";
  import { OPENING_LIBRARY } from "../status-copy.js";
  import Credit from "./Credit.svelte";
  import GridToolbar from "./GridToolbar.svelte";
  import ItemName from "./ItemName.svelte";
  import MediaThumbnail from "./MediaThumbnail.svelte";

  let { gallery, imageIndex = null, place = $bindable(galleryStart()), scroller, opening = false }: {
    gallery: ExhibitsJson;
    imageIndex?: ImageIndex | null;
    /** Kept by the shell, so that a visitor who comes back from an exhibit is where they left. */
    place?: GalleryPlace;
    /** The shell's element that scrolls this gallery. */
    scroller?: HTMLElement | undefined;
    /** The page as it is built, before the app runs: the links work, and the search and the switches do not. */
    opening?: boolean;
  } = $props();

  // The public hall lists only LISTED exhibits (Archie-77b2) — an unlisted card is reachable by direct
  // URL but absent here. `hidden` also drops unlisted exhibits' tiles from the all-images wall below.
  const listed = (exhibits: ExhibitsJson["exhibits"]) => (reader.host.showUnlisted ? exhibits : listedExhibits(exhibits));
  const cards = $derived(listed(hallOrder(gallery.exhibits, isLiveSlug)));
  const hidden = $derived(reader.host.showUnlisted ? new Set<string>() : unlistedSlugSet(gallery.exhibits));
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
  const images = $derived(imageIndex?.images.filter((e) => !hidden.has(e.exhibitSlug)) ?? []);
  const search = $derived(searchTitles([...cards, ...images], place.query));
  const shownCards = $derived(filterByTitle(cards, place.query, search));
  const shownImages = $derived(filterByTitle(images, place.query, search));

  // Density (Phase 4, reused): a 2-step per-device preference, the same one for the cards, the wall and
  // the objects of an exhibit.
  let density = $state<Density>("compact");
  let main: HTMLElement;
  onMount(async () => {
    await tick(); // the density, read by the toolbar, sets the height of the page, and with it what a scroll position means
    if (!scroller) return;
    scroller.scrollTop = place.scrollTop;
    if (place.opened) main.querySelector<HTMLElement>(`a[href="${CSS.escape(place.opened)}"]`)?.focus({ preventScroll: true });
  });
  const remember = (e: MouseEvent & { currentTarget: HTMLAnchorElement }) => { place.opened = e.currentTarget.getAttribute("href"); };
  const minCol = $derived(densityMetrics(density).minCol);

  let toolbar: GridToolbar | undefined = $state();
  function setView(view: GalleryPlace["view"]) { place.view = view; void toolbar?.showFromStart(); }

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

<main class="gallery" bind:this={main} use:natural>
  <header class="intro">
    <h1 dir="auto">{title}</h1>
    {#if gallery.library.summary}
      <p bind:this={summaryElement} id={summaryId} dir="auto" class="blurb" class:expanded={place.summaryExpanded}>{gallery.library.summary}</p>
      {#if summaryOverflows}
        <button class="summary-toggle text-link" type="button" aria-expanded={place.summaryExpanded}
          aria-controls={summaryId} onclick={() => (place.summaryExpanded = !place.summaryExpanded)}>
          {place.summaryExpanded ? "Show less" : "Read more"}
        </button>
      {/if}
    {/if}
    <p class="credit-row"><Credit rights={gallery.library} tone="paper" /></p>
    {#if saved.sentence}<p class="saved">{saved.sentence}</p>{/if}
  </header>

  {#if cards.length > 0}
    <!-- One name for one corpus: the box searches the whole library, so it says so and never swaps
         meaning underneath the reader. -->
    <GridToolbar bind:this={toolbar} bind:query={place.query} bind:density {scroller} opening={opening ? OPENING_LIBRARY : undefined}
      search={wall ? { placeholder: "Search this library…", label: "Search this library by title" } : { placeholder: "Search exhibits…", label: "Search exhibits by title" }}>
      <!-- The lens governs BROWSING only, so it hides while a search is live (V6). -->
      {#if wall && !searching}
        <div class="switch views" role="group" aria-label="Gallery view">
          <button type="button" class:on={place.view === "exhibits"} aria-pressed={place.view === "exhibits"} onclick={() => setView("exhibits")}>Exhibits <span class="n">{cards.length}</span></button>
          <button type="button" class:on={place.view === "wall"} aria-pressed={place.view === "wall"} onclick={() => setView("wall")}>All images</button>
        </div>
      {/if}
    </GridToolbar>
  {/if}

  {#if cards.length === 0}
    <p class="empty">No exhibits published yet.</p>
  {:else if searching}
    <!-- SEARCH MODE (V6): both corpora, whatever the lens was set to. A group with nothing in it is not named: an
         "Exhibits (0)" above the hits pushes them down and reads as if the search had failed. -->
    <div class="results">
      <CloseMatches {search} query={place.query} />
      {#if shownCards.length > 0}
        <h2 class="group-head">Exhibits ({shownCards.length})</h2>
        {@render cardGrid(shownCards)}
      {/if}
      {#if shownImages.length > 0}
        <h2 class="group-head">Images ({shownImages.length})</h2>
        {@render wallGrid(shownImages)}
      {/if}
      {#if shownCards.length + shownImages.length === 0}<p class="empty">Nothing in this library matches “{place.query}”.</p>{/if}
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
            <span class="cover cover-fallback" dir="auto">{ex.title}</span>
          {/if}
          <span class="caption">
            <span class="c-title" dir="auto" title={ex.title}>{ex.title}</span>
            {#if saved.marked.has(ex.slug)}<span class="mark">{isLiveSlug(ex.slug) ? "This browser" : "On this site"}</span>{/if}
            {#if ex.description}<span class="desc" dir="auto">{ex.description}</span>{/if}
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
      {@const picture = publishedAssetUrl(img.thumbnail) ?? ""}
      <li>
        <a class="tile" href={address({ view: "exhibit", slug: img.exhibitSlug, objectId: img.objectId })} onclick={remember}>
          <MediaThumbnail object={{ ...img, thumbnail: picture, source: picture }} />
          <span class="t-caption">
            <ItemName name={img.title || "Untitled"} />
            <span class="t-exhibit" dir="auto" title={exhibit}>{exhibit}</span>
          </span>
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

<style>
  /* The sister of Studio's library page: a picture with its own edge, a name, and a quiet line. */
  .gallery { max-width: 75rem; box-sizing: border-box; margin: 0 auto; --page-gutter: var(--space-6); padding: var(--space-8) var(--page-gutter) var(--space-12); }
  .intro { margin-bottom: var(--space-6); max-width: 40rem; }
  .intro h1 { font-family: var(--font-title); font-weight: 400; font-size: var(--text-title); line-height: calc(1em + 4px); margin: 0 0 var(--space-2); color: var(--ink-paper-primary); overflow-wrap: anywhere; }
  .blurb { white-space: pre-line; font-family: var(--font-ui); font-size: var(--text-lede); line-height: 1.5; color: var(--ink-paper-secondary); margin: 0; }
  .credit-row { margin: var(--space-3) 0 0; }
  .saved { margin: var(--space-3) 0 0; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-paper-secondary); }
  .summary-toggle { display: none; }
  .n { font-family: var(--font-ui); font-size: var(--text-ui-sm); font-variant-numeric: tabular-nums; color: var(--ink-paper-secondary); }

  .grid { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--grid-min, 280px), 1fr)); gap: var(--space-6); }
  .card, .tile { display: flex; flex-direction: column; gap: var(--space-2); height: 100%; text-decoration: none; border-radius: var(--radius); }
  .card:hover .c-title, .tile:hover :global(.name) { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.18em; }
  .card:focus-visible, .tile:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
  .group-head { margin: 0 0 var(--space-4); font-family: var(--font-ui); font-size: var(--text-ui-sm); font-weight: 600; color: var(--ink-paper-secondary); }
  .results .group-head:not(:first-child) { margin-top: var(--space-8); }

  .cover { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background-color: var(--surface-canvas-overlay); border-radius: var(--radius); }
  .cover-fallback { display: flex; align-items: center; justify-content: center; padding: var(--space-4); box-sizing: border-box; text-align: center; overflow-wrap: anywhere; font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); line-height: 1.2; color: var(--ink-canvas-secondary); }
  .caption, .t-caption { display: flex; flex-direction: column; gap: var(--space-1); }
  /* LARAZ has one weight and narrow spaces. */
  .c-title { font-family: var(--font-heading); font-size: var(--text-lede); font-weight: 400; word-spacing: 0.08em; line-height: 1.2; color: var(--ink-paper-primary); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
  .mark { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-secondary); }
  .desc { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-paper-secondary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }

  /* All images: the plate and the name of an exhibit's items, so that the captions line up and a tile's
     height does not depend on its picture: the kept scroll position stays true before a picture loads. */
  .t-exhibit { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-paper-secondary); }

  .empty { margin: var(--space-6) 0; font-family: var(--font-heading); font-size: var(--text-lede); word-spacing: 0.08em; line-height: 1.5; color: var(--ink-paper-secondary); }

  @container reader (max-width: 600px) {
    .gallery { --page-gutter: var(--space-4); padding-top: var(--space-5); }
    .intro { margin-bottom: var(--space-4); }
    .intro h1 { font-size: 1.75rem; }
    .blurb { font-size: var(--text-note); }
    .blurb:not(.expanded) { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }
    /* 37 px: the page that is built before the app keeps this room for it (index.astro of the Viewer). */
    .summary-toggle { display: block; padding: var(--space-2) 0; font-size: var(--text-ui-sm); line-height: 1.3125rem; }
    .grid { gap: var(--space-5) var(--space-3); }
  }
</style>
