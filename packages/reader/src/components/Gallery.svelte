<script lang="ts" module>
  /** The words that a search read, for each gallery that is loaded. A visitor who comes back from a note finds the page as it was. */
  const kept = new WeakMap<object, LibraryWords>();
</script>

<script lang="ts">
  import CloseMatches from "@render/svelte/CloseMatches.svelte";
  import { useReader } from "../reader.svelte.js";
  const reader = useReader();
  const { address, natural, library: { isLiveSlug, keptIn, publishedAssetUrl, loadWords } } = reader;
  const summaryId = $props.id();
  // The Library Gallery (UX-Q7) — rendered FROM exhibits.json at runtime, PLUS an
  // all-images wall from the baked image index (ADR-0023 / Phase 3.3). One surface, two views (Exhibit
  // cards / all-images wall), one search box that finds exhibits, items and notes. Cards link via the hash
  // router (#/<slug>); wall images link to the object in its exhibit (#/<slug>/o/<id>) — the shell handles
  // navigation, no page reload. The wall only appears when the image index loaded (older trees: cards only).
  import { onMount, tick, untrack } from "svelte";
  import { valueText, type ExhibitsJson, type ImageIndex } from "@render/core";
  import { corpusOf, findInLibrary, type FoundNote, type FoundText, type LibraryWords } from "../library-search.js";
  import Status from "@render/svelte/Status.svelte";
  import FoundRows from "./FoundRows.svelte";
  import { hasWall, listedExhibits, unlistedSlugSet, searchActive, coverFallbacks, galleryStart, savedOnlyHere, hallOrder, type GalleryPlace } from "../gallery-view.js";
  import { type Density, densityMetrics } from "../grid-density.js";
  import { OPENING_LIBRARY } from "../status-copy.js";
  import Credit from "./Credit.svelte";
  import { arrive } from "../lib/focus.js";
  import GridToolbar from "./GridToolbar.svelte";
  import ItemName from "./ItemName.svelte";
  import MediaThumbnail from "./MediaThumbnail.svelte";

  let { gallery, imageIndex = null, place = $bindable(galleryStart()), scroller, opening = false, arriving = false }: {
    /** The visitor came from an exhibit that is gone. */
    arriving?: boolean;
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
  const saved = $derived(savedOnlyHere(cards.map((ex) => ex.slug), isLiveSlug, keptIn));
  // The desktop app shows its own library and the examples that are inside the app: there is no site.
  const MARKS = keptIn === "computer" ? { own: "This computer", other: "Comes with Archie" } : { own: "This browser", other: "On this site" };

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

  // The titles are here, so they are found at once. The words of the notes are asked for at the first typed letter.
  let words = $state.raw<LibraryWords | undefined>(untrack(() => kept.get(gallery)));
  let attempt = $state(0);
  $effect(() => {
    void attempt;
    const of = gallery, known = kept.get(of);
    if (known) { words = known; return; }
    if (!searching) return;
    let left = false;
    void loadWords().then((read) => {
      if (left) return;
      words = read;
      if (read.state !== "failed") kept.set(of, read);
    });
    return () => { left = true; };
  });
  const again = () => { words = undefined; attempt++; };
  const corpus = $derived(corpusOf(cards, images, words?.items, words?.exhibits));
  const found = $derived(findInLibrary(corpus, place.query, words !== undefined && words.state !== "failed"));
  const count = (query: string, { cards, items, notes, texts } = findInLibrary(corpus, query, false)) => cards.length + items.length + notes.length + texts.length;
  const nothing = $derived(count(place.query, found) === 0);
  // One letter finds thousands of them, and each would be drawn. The first ones say if the search is right.
  const FIRST = { items: 24, notes: 12, texts: 6 };
  const first = <T,>(all: T[], of: keyof typeof FIRST) => (place.all[of] === place.query ? all : all.slice(0, FIRST[of]));
  const itemAt = $derived(new Map(images.map((i) => [`${i.exhibitSlug}/${i.objectId}`, i])));
  const noteRow = (note: FoundNote) => {
    const item = itemAt.get(`${note.exhibitSlug}/${note.objectId}`);
    return { to: { view: "exhibit" as const, slug: note.exhibitSlug, noteId: note.id }, text: note.text, tags: note.tags, item, where: `${item?.title || note.itemTitle || "Untitled"} · ${titles.get(note.exhibitSlug) ?? ""}` };
  };
  const textRow = ({ exhibitSlug, sectionId, noteId, title, text }: FoundText) => ({
    to: { view: "exhibit" as const, slug: exhibitSlug, ...(sectionId ? { sectionId } : { noteId: noteId! }) },
    text: text || title, where: `${sectionId ? "Section" : "Reading"} “${title}” · ${titles.get(exhibitSlug) ?? ""}`,
  });
  // A site of an older Archie does not offer all its words. That is said with each search, also with one that finds something.
  const LIMITS = { absent: "Only titles were searched. The notes of this library can’t be searched from here.", items: "The narratives and readings of this library can’t be searched from here." };
  const READ = { absent: "titles", items: "titles, details and notes", "no-credits": "titles, details, notes, sections and readings", whole: "titles, details, credits, notes, sections and readings" };
  const countOf = (n: number, read: boolean) => n || (!words ? "…" : read ? 0 : "–");
  const heads: Record<string, HTMLElement | undefined> = $state({});
  /** A text is a section of the narrative, or what a reading says of itself. */
  const texts = $derived([{ name: "Sections", all: found.texts.filter((t) => t.sectionId) }, { name: "Readings", all: found.texts.filter((t) => !t.sectionId) }]);
  const groups = $derived([["Exhibits", found.cards.length], ["Items", found.items.length], ["Notes", countOf(found.notes.length, words?.state === "whole" || words?.state === "no-credits" || words?.state === "items")], ...texts.map(({ name, all }) => [name, countOf(all.length, words?.state === "whole" || words?.state === "no-credits")] as const)]);

  const notThere = $derived(nothing && words && words.state !== "failed" ? `No “${place.query}” in the ${READ[words.state]} of this library.` : "");
  /** For a screen reader: what the search has found, once all was read. That a part could not be read is an alert. */
  const told = $derived(!searching || words?.state === "failed" ? "" : !words ? "Looking in the notes…" : notThere || groups.filter(([, n]) => typeof n === "number" && n > 0).map(([name, n]) => `${name} ${n}`).join(", "));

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
  // borrowed cover that 404s falls through to the title rather than re-arming the explicit one. The same address is not
  // tried again: an <img> whose `src` does not change tells of no second error.
  const covers = $derived(coverFallbacks(imageIndex));
  function coverSrcOf(ex: { slug: string; cover?: string }): { src: string; key: string } | null {
    const declared = publishedAssetUrl(ex.cover); // tree-relative refs need the serving base (V7)
    if (declared && !failed.has(ex.slug)) return { src: declared, key: ex.slug };
    const borrowed = publishedAssetUrl(covers.get(ex.slug));
    const key = `fb:${ex.slug}`;
    if (borrowed && borrowed !== declared && !failed.has(key)) return { src: borrowed, key };
    return null;
  }
</script>

<main class="gallery" bind:this={main} use:natural>
  <header class="intro">
    <h1 dir="auto" use:arrive={arriving && !place.opened}>{title}</h1>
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

  <p class="told" role="status">{told}</p>
  {#if cards.length > 0}
    <!-- One name for one corpus: the box searches the whole library, so it says so and never swaps
         meaning underneath the reader. -->
    <GridToolbar bind:this={toolbar} bind:query={place.query} bind:density {scroller} opening={opening ? OPENING_LIBRARY : undefined}
      search={{ placeholder: "Search this library…", label: "Search exhibits, items and notes" }}>
      <!-- The lens governs BROWSING only, so while a search is live the way to each group is in its place (V6). -->
      {#if searching}
        <div class="switch" role="group" aria-label="Search results">
          {#each groups as [name, n] (name)}
            <button type="button" disabled={!heads[name]} onclick={() => toolbar?.goTo(heads[name]!)}>{name} <span class="n">{n}</span></button>
          {/each}
        </div>
      {:else if wall}
        <div class="switch views" role="group" aria-label="Gallery view">
          <button type="button" class:on={place.view === "exhibits"} aria-pressed={place.view === "exhibits"} onclick={() => setView("exhibits")}>Exhibits <span class="n">{cards.length}</span></button>
          <button type="button" class:on={place.view === "wall"} aria-pressed={place.view === "wall"} onclick={() => setView("wall")}>All items</button>
        </div>
      {/if}
    </GridToolbar>
  {/if}

  {#if cards.length === 0}
    <p class="empty">No exhibits published yet.</p>
  {:else if searching}
    <!-- SEARCH MODE (V6): all groups, whatever the lens was set to. A group with nothing in it is not named: an
         "Exhibits (0)" above the hits pushes them down and reads as if the search had failed. -->
    <div class="results">
      {#if words?.state === "failed"}
        <Status error strip text="The notes, sections and details couldn’t be loaded, so they are not searched." action={{ label: "Try again", run: again }} />
      {/if}
      {#if words?.state === "absent" || words?.state === "items"}<p class="limits" role="status">{LIMITS[words.state]}</p>{/if}
      <CloseMatches search={found.search} query={place.query} texts={corpus.all} {count} ontry={(q) => (place.query = q)} />
      {#if found.cards.length > 0}
        <h2 class="group-head" tabindex="-1" bind:this={heads.Exhibits}>Exhibits ({found.cards.length})</h2>
        {@render cardGrid(found.cards)}
      {/if}
      {#if found.items.length > 0}
        <h2 class="group-head" tabindex="-1" bind:this={heads.Items}>Items ({found.items.length})</h2>
        {@const shown = first(found.items, "items")}
        {@render wallGrid(shown)}
        {#if shown.length < found.items.length}<button type="button" class="text-link all-found" onclick={() => (place.all.items = place.query)}>Show all {found.items.length} items</button>{/if}
      {/if}
      {#if found.notes.length > 0}
        <h2 class="group-head" tabindex="-1" bind:this={heads.Notes}>Notes ({found.notes.length})</h2>
        {@const shown = first(found.notes, "notes")}
        <FoundRows label="Notes that were found" rows={shown.map(noteRow)} query={place.query} onopen={remember} />
        {#if shown.length < found.notes.length}<button type="button" class="text-link all-found" onclick={() => (place.all.notes = place.query)}>Show all {found.notes.length} notes</button>{/if}
      {/if}
      {#each texts as { name, all } (name)}{#if all.length > 0}
        <h2 class="group-head" tabindex="-1" bind:this={heads[name]}>{name} ({all.length})</h2>
        {@const shown = first(all, "texts")}
        <FoundRows label={`${name} that were found`} rows={shown.map(textRow)} query={place.query} onopen={remember} />
        {#if shown.length < all.length}<button type="button" class="text-link all-found" onclick={() => (place.all.texts = place.query)}>Show all {all.length} {name.toLowerCase()}</button>{/if}
      {/if}{/each}
      <p class="looking">{words ? "" : "Looking in the notes…"}</p>
      <!-- Said only when all was read, and only of what was read: a credit, for one, is not. -->
      {#if notThere}<p class="empty">{notThere}</p>{/if}
    </div>
  {:else if place.view === "exhibits"}
    {@render cardGrid(cards.map((of) => ({ of, where: null })))}
  {:else}
    <!-- All items: one entry per Object from the baked index; a click opens the Object in its
         Exhibit (#/<slug>/o/<id>). -->
    {@render wallGrid(images.map((of) => ({ of, where: null })))}
  {/if}
</main>

<!-- The two result grids as snippets so search mode and browse mode render the SAME markup — the groups
     are a different arrangement of one gallery, not a second gallery. -->
{#snippet cardGrid(items: typeof found.cards)}
  <ul class="grid" class:compact={density === "compact"} style:--grid-min={minCol}>
    {#each items as { of: ex, where } (ex.slug)}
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
            {#if saved.marked.has(ex.slug)}<span class="mark">{isLiveSlug(ex.slug) ? MARKS.own : MARKS.other}</span>{/if}
            {#if where ?? ex.description}<span class="desc" dir="auto">{where ?? valueText(ex.description ?? "")}</span>{/if}
          </span>
        </a>
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet wallGrid(items: typeof found.items)}
  <ul class="grid" class:compact={density === "compact"} style:--grid-min={minCol}>
    {#each items as { of: img, where } (`${img.exhibitSlug}/${img.objectId}`)}
      {@const exhibit = titles.get(img.exhibitSlug) ?? ""}
      {@const picture = publishedAssetUrl(img.thumbnail) ?? ""}
      <li>
        <a class="tile" href={address({ view: "exhibit", slug: img.exhibitSlug, objectId: img.objectId })} onclick={remember}>
          <MediaThumbnail object={{ ...img, thumbnail: picture, source: picture }} />
          <span class="t-caption">
            <ItemName name={img.title || "Untitled"} />
            {#if where}<span class="desc" dir="auto">{where}</span>{/if}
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

  .group-head:focus { outline: none; } /* it is only a place to go on from */
  .all-found { margin-top: var(--space-4); }
  .looking { margin: var(--space-6) 0 0; font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-secondary); }
  .limits { margin: 0 0 var(--space-4); font-family: var(--font-ui); font-size: var(--text-note); color: var(--ink-paper-secondary); }
  .looking:empty { margin: 0; }

  .cover { display: block; width: 100%; aspect-ratio: 4 / 3; object-fit: cover; background-color: var(--surface-canvas-overlay); border-radius: var(--radius); }
  .cover-fallback { min-height: 0; overflow: hidden; display: flex; align-items: safe center; justify-content: center; padding: var(--space-4); box-sizing: border-box; text-align: center; overflow-wrap: anywhere; font-family: var(--font-heading); word-spacing: 0.08em; font-size: var(--text-lede); line-height: 1.2; color: var(--ink-canvas-secondary); }
  .caption, .t-caption { display: flex; flex-direction: column; gap: var(--space-1); }
  /* LARAZ has one weight and narrow spaces. */
  .c-title { font-family: var(--font-heading); font-size: var(--text-lede); font-weight: 400; word-spacing: 0.08em; line-height: 1.2; color: var(--ink-paper-primary); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; line-clamp: 3; overflow: hidden; }
  .mark { font-family: var(--font-ui); font-size: var(--text-ui-xs); color: var(--ink-paper-secondary); }
  .desc { font-family: var(--font-ui); font-size: var(--text-ui-sm); line-height: 1.4; color: var(--ink-paper-secondary); display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; }

  /* All items: the plate and the name of an exhibit's items, so that the captions line up and a tile's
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
