<script lang="ts">
  // One reader — "one smart hall". Reads the place its host is at, routes to the Gallery / an ExhibitView /
  // the empty hall, and follows the host when that place changes. Two data sources
  // behind one shell (ADR-0008): HOSTED (baked tree, fetched) auto-detected by presence; PORTABLE (an
  // opened `.archie.zip`). Mode is detected at boot: try to load a library; on "no baked tree" (404)
  // show the empty hall; a `?src=` (ADR-0009) opens a hosted zip first.
  // It fills the element that it is mounted in, and takes nothing from the page around that but `host`.
  import { flushSync, onMount, setContext } from "svelte";
  import { on } from "svelte/events";
  import { languageOf, parseRoute, breadcrumbFor, shownKeys, LIVE_CHANNEL, type ViewerRoute, type ExhibitsJson, type ImageIndex } from "@render/core";
  import { CITE_GALLERY, type GalleryRef } from "../cite-context.js";
  import { bootErrorMessage, gotNoAnswer, libraryFailure, OFFLINE_LIBRARY, whyNoAnswer, type HomeLibrary } from "../published.js";
  import type { GivenLibrary } from "../given-library.js";
  import type { ReaderHost } from "../reader-host.js";
  import { inPlace } from "../lib/in-place.js";
  import { sayLanguage } from "../lib/say-language.js";
  import { createReader, provideReader } from "../reader.svelte.js";
  import CanvasStepper from "./CanvasStepper.svelte";
  import Notice from "./Notice.svelte";
  import ScaleCue from "./ScaleCue.svelte";
  import { galleryStart, hasLibraryPage, onlyExhibit } from "../gallery-view.js";
  // ExhibitView is imported LAZILY in the exhibit-route block below — its subtree (Reader/NarrativeReader →
  // @render/svelte → @render/mount/read) pulls OpenSeadragon, which the gallery landing does not need.
  // Static-importing it here forced that chunk onto the highest-traffic page.
  import Status from "@render/svelte/Status.svelte";
  import Failed from "./Failed.svelte";
  import { EXHIBIT_FAILED, LIBRARY_FAILED, OPENING_EXHIBIT, OPENING_LIBRARY } from "../status-copy.js";
  import { lazyComponent } from "../lib/lazy.svelte.js";
  import EmptyHall from "./EmptyHall.svelte";

  let { host, home, given, onready, onownlibrary }: {
    host: ReaderHost;
    /** The site's own libraries, for the reader that is the site's page. */
    home?: HomeLibrary;
    /** The library that the page opens itself. */
    given?: GivenLibrary | undefined;
    /** There is something to show: the library, the empty hall, or what went wrong. */
    onready?: () => void;
    /** Whether this browser's own Studio library is in the gallery. Not told for a library from a link. */
    onownlibrary?: (here: boolean) => void;
  } = $props();
  // svelte-ignore state_referenced_locally -- a reader has one host for its life
  const reader = provideReader(createReader(host, home));
  const {
    loadGallery, loadImageIndex, probeViewerMode, openLibraryFromSrc, openLibraryFromFile, closePortableLibrary,
    hasLiveSource, initLiveSource, studioHasToFinish, isPortable, openExhibitWasReplaced, dispose,
  } = reader.library;
  const { address, natural } = reader;
  let route = $state<ViewerRoute>({ view: "gallery" });
  let gallery = $state<ExhibitsJson | null>(null);
  let imageIndex = $state<ImageIndex | null>(null); // ADR-0023 wall source; null → Gallery hides the wall
  // Expose the loaded gallery to the cite-card layer (ProseCites) without prop-drilling — a getter ref
  // so consumers re-derive as the library loads. See cite-context.ts.
  setContext(CITE_GALLERY, { get value() { return gallery; }, get images() { return imageIndex; } } satisfies GalleryRef);
  let phase = $state<"probing" | "empty" | "ready" | "error" | "unavailable">("probing");
  let errorMsg = $state("");
  let openError = $state(""); // shown in the empty hall when an open attempt fails
  // The library chooser is a DISMISSIBLE SURFACE, not a place (Archie-4635 / audit V1+V2). It used to be
  // expressed as `phase = "empty"` with the current library torn down first, which made "Open another
  // library" a one-way door: the hall's only control was "Open a library…", Esc did nothing, and browser
  // Back restored the ADDRESS while leaving the hall on screen. Keeping it separate from `phase` means the
  // library being read survives underneath, so Cancel/Esc/navigation can return to it. CONTEXT's rule that
  // scrimmed surfaces aren't places is why the address deliberately stays put while it's open.
  let choosing = $state(false);
  // Something to go back TO — false in genuine empty state (no baked tree, or portable before first open),
  // where the hall is the whole app and there is nothing to cancel.
  const canCancelChoosing = $derived(choosing && phase === "ready");
  // The slug rung's degrade notice (audit V3). The object/note/section rungs announce themselves from
  // inside ExhibitView, but a bad SLUG degrades to the Gallery — which ExhibitView never
  // renders — so the notice for that rung has to live up here, or it can't be shown at all.
  let degradeNotice = $state("");
  /** Where Studio is, while this browser's own exhibits wait for it to finish a change. */
  let finishIn = $state<string | null>(null);
  async function lookForOwnLibrary(): Promise<boolean> {
    const here = await initLiveSource();
    finishIn = studioHasToFinish()?.studio ?? null;
    return here;
  }

  // Whoever follows a link to an exhibit does not see the gallery, and most of them never do. Its code comes with the
  // list of exhibits when the gallery is what opens (`boot`), and else when the visitor goes to it. Not sooner: a browser can remember
  // that a script did not arrive, and then the click fails also when the connection is good again.
  const GalleryLazy = lazyComponent(() => import("./Gallery.svelte"));
  let galleryPlace = $state(galleryStart());
  let frame = $state<HTMLElement>();
  let routeElement = $state<HTMLElement>();
  let exhibit = $state.raw<ReturnType<typeof import("./ExhibitView.svelte").default>>();
  const bar = $derived(exhibit?.bar);
  /** Call before anything takes the gallery off the page: after that, its scroll position is gone. */
  function keepGalleryScroll() {
    if (phase === "ready" && route.view === "gallery" && !choosing && routeElement) galleryPlace.scrollTop = routeElement.scrollTop;
  }

  /** The only exhibit of the library that is open. */
  const only = $derived(gallery ? onlyExhibit(gallery, host.showUnlisted) : undefined);
  const pastThisLibrary = (): string => `That link leads past what this library holds — showing ${only ? "the one exhibit it has" : "the library"} instead`;
  /** Where a visitor comes who asked for the library and not for a place in it. */
  const front = (): ViewerRoute => (only ? { view: "exhibit", slug: only } : { view: "gallery" });

  /** The page around the reader opens a place in it. `null`: its link leads past what the library holds. */
  export function arrive(place: ViewerRoute | null) {
    if (phase !== "ready") return;
    const to = place?.view === "exhibit" ? place : front();
    const hash = address(to);
    if (hash !== host.read().hash || choosing) host.push({ hash, state: null });
    // Always as an arrival: to match a link from another program, every exhibit may have been opened, and then
    // the pictures of the one on the screen are gone.
    keepGalleryScroll();
    choosing = false;
    route = to;
    degradeNotice = place ? "" : pastThisLibrary();
  }

  /** The IIIF identifier of the item that is on the screen. Null while none is. */
  export const openCanvas = (): string | null => (phase === "ready" && !choosing ? exhibit?.openCanvas() ?? null : null);

  /** The step that Back takes away from the chooser. Its address is that of the place below it. */
  const CHOOSER = { choosing: true };
  let goingBack = false; // going back takes a moment, and a second Escape in it would leave the library
  const atChooser = () => (host.read().state as Partial<typeof CHOOSER> | null)?.choosing === true;

  let visiting = $state(false); // the place that is open was not what the page came with
  function sync() {
    const next = parseRoute(host.read().hash);
    // A source change replaces the entire library session. A new start also cancels everything that is
    // under way, and makes Back use exactly the same path as a copied address.
    if (next.src !== reader.source) { host.restart(); return; }
    degradeNotice = ""; // a fresh navigation supersedes any previous degrade announcement
    if (phase === "ready" && atChooser()) { showChooser(); return; }
    visiting = phase === "ready";
    if (exhibit?.goTo(next)) return;
    keepGalleryScroll();
    route = next;
    if (gallery && !hasLibraryPage(gallery, host.showUnlisted)) goToOnly();
    // V2: any navigation — including browser Back — dismisses the chooser. Without this the hash changed
    // underneath a hall that stayed mounted, so the address said "#/{slug}" while the pixels said "no
    // library open", and only a reload reconciled them. Guarded on `ready` so a genuine empty state (no
    // library at all) still shows the hall after a hashchange.
    if (phase === "ready") choosing = false;
  }

  /** The visitor wants a link in another tab: a key held down, the middle button, or the browser's own menu. In
   *  someone else's page `#/…` is no address, so for that moment the link has the one that the library's own viewer
   *  knows. The browser reads it after this. False when there is none: the link then opens here. */
  function pointElsewhere(link: HTMLAnchorElement, hash: string, until: "now" | "next use"): boolean {
    if (!host.elsewhere) return true;
    const url = host.elsewhere(hash);
    if (url === null) return false;
    const back = () => { if (link.getAttribute("href") === url) link.setAttribute("href", hash); };
    link.href = url;
    if (until === "now") setTimeout(back);
    else for (const use of ["pointerdown", "keydown"]) window.addEventListener(use, back, { capture: true, once: true });
    return true;
  }
  function offerElsewhere(e: MouseEvent) {
    const link = (e.target as Element).closest?.("a");
    const hash = link?.getAttribute("href");
    if (hash?.startsWith("#/") && !link!.target) pointElsewhere(link!, hash, "next use");
  }

  /** A link to a place in this reader. The host may not know such an address, so the browser does not follow it. */
  function followLink(e: MouseEvent) {
    const link = (e.target as Element).closest?.("a");
    const hash = link?.getAttribute("href");
    if (!hash?.startsWith("#/") || link!.target || e.defaultPrevented || e.button > 1) return;
    if ((e.button === 1 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) && pointElsewhere(link!, hash, "now")) return;
    e.preventDefault();
    if (hash === host.read().hash) return;
    // The same click can select what the link stands in, such as a section. Its address is written first, so
    // that Back returns to the link.
    flushSync();
    exhibit?.leaving();
    host.push({ hash, state: null });
    sync();
  }

  /** On paper, first in the box: a page that cuts the box off then still says where the rest is. For a reader that is the
   *  page itself, the browser prints the address. */
  let web = $state<string | null>(null);

  // Cold-arrival (§96): a deep-link to an exhibit/note landed, but no library is open here.
  const coldArrival = $derived(phase === "empty" && route.view === "exhibit" && !reader.source);

  /** From the hall to the only exhibit. In place of the address, so that Back does not lead to the hall and from there
   *  here again. */
  function goToOnly() {
    if (route.view !== "gallery" || !only) return;
    route = { view: "exhibit", slug: only };
    host.replace({ hash: address(route), state: null });
  }

  /** A library is available (hosted tree or an opened zip) — load the gallery, and go to its exhibit if it has one. */
  async function loadAndShow(): Promise<boolean> {
    try {
      const g = await loadGallery();
      // It is there before the page takes away its own gallery, or the line that says what is opening.
      if (route.view === "gallery" && !onlyExhibit(g, host.showUnlisted)) await GalleryLazy.preload();
      gallery = g;
      // ADR-0023 wall source — fire-and-forget so the landing (esp. on the only exhibit, below)
      // never waits on images.json; the wall populates reactively when it resolves, null → cards-only.
      void loadImageIndex().then((i) => (imageIndex = i));
      goToOnly();
      choosing = atChooser(); // after a reload
      phase = "ready";
      return true;
    } catch {
      return false;
    }
  }

  // Slug-level degrade-upward (Phase 3 / 4.3): a deep-link to an exhibit slug ABSENT from the loaded
  // library used to throw a full-screen error (loadPublishedExhibit → readExhibitTree 404 → status=error).
  // Mirror the note-rung degrade (ExhibitView.arriveAtNote linkMissing): never a dead error screen — fall
  // back to the Gallery, or, when the library holds exactly ONE exhibit, straight into that exhibit. The
  // load lives in ExhibitView; it calls this on a load failure. False: the library does hold that exhibit, so
  // the exhibit says that it did not load. An offline viewer has no use for "Try again", and shows the library.
  function degradeToGallery(slug: string): boolean {
    const exhibits = gallery?.exhibits ?? [];
    if (exhibits.some((e) => e.slug === slug) && !(host.offline && exhibits.length > 1)) return false;
    if (only) {
      // One-exhibit library: a bad slug can only have meant the single real exhibit — land in it.
      route = { view: "exhibit", slug: only };
      degradeNotice = "That exhibit isn’t in this library — showing the one it holds instead";
    } else {
      route = { view: "gallery" };
      degradeNotice = host.offline ? "This viewer is offline and can’t open that exhibit — showing the library instead"
        : "That exhibit isn’t in this library — showing the library instead";
    }
    // V3: SAY SO. This rung degraded silently, while the object/note/section rungs each announced
    // themselves — a reader who followed a link to one exhibit landed on a gallery of six and was told
    // nothing. The notice component existed and worked; this rung just wasn't using it.
    // V4: normalize the address with `replace`: it adds no history entry, so Back still goes where the visitor
    // came from rather than bouncing off the dead target. Same policy now applies on the note/object/section rungs inside ExhibitView.
    const want = address(route);
    if (host.read().hash !== want) host.replace({ hash: want, state: null });
    return true;
  }

  // Live refresh (no reload): re-probe the working store + reload the gallery IN PLACE so a newly-
  // authored exhibit appears without a restart. Doesn't touch route/phase (the open exhibit is
  // undisturbed), except when Studio opened another library: the files of the open exhibit are then gone,
  // so it opens again, or its load degrades to the gallery when the new library does not have it. Guarded against overlap; skips portable mode (an opened .archie.zip is static). From
  // the empty hall a signal may mean a first library now exists — re-boot to pick it up.
  let refreshing = false;
  async function refreshLive(): Promise<void> {
    if (!hasLiveSource || refreshing || isPortable() || reader.source) return;
    refreshing = true;
    try {
      if (phase === "ready") {
        await lookForOwnLibrary();
        gallery = await loadGallery();
        imageIndex = await loadImageIndex();
        if (route.view === "exhibit" && openExhibitWasReplaced()) {
          const here = parseRoute(host.read().hash); // the place inside the exhibit, which `route` does not follow
          route = here.view === "exhibit" ? here : { ...route };
          galleryPlace = galleryStart();
          degradeNotice = "Another library was opened in Studio, so this exhibit was opened again";
        }
      } else if (phase === "empty") {
        await boot();
      }
    } catch {
      /* transient (e.g. a read during a Studio write) — keep the current view; the next focus/signal retries */
    } finally {
      refreshing = false;
    }
  }

  let gone = false;
  async function boot() {
    route = parseRoute(host.read().hash);
    reader.source = route.src;
    // The exhibit's code does not depend on the library, so it does not wait for it. The exhibit block
    // below imports it again, gets this same module, and is the one that tells the reader of a failure.
    // Nor does the code of an item's page wait for the exhibit's.
    const first = given?.likely ?? route;
    if (first.view === "exhibit") {
      import("./ExhibitView.svelte").catch(() => {});
      if (first.objectId) import("./Reader.svelte").catch(() => {});
    } else void GalleryLazy.preload();
    if (given && !given.open) { phase = "empty"; return; }
    if (given?.open) {
      try {
        await given.open(reader.library);
        const start = await given.start(reader.library);
        const hash = address(start ?? { view: "gallery" });
        if (hash !== host.read().hash) host.replace({ hash, state: null }); // else a reload keeps what it knew of this place
        route = start ?? { view: "gallery" };
        if (!(await loadAndShow())) throw new Error("This file isn’t an Archie library.");
        degradeNotice = start ? "" : pastThisLibrary();
      } catch (e) {
        if (gone) return;
        const reason = e instanceof Error ? e.message : "";
        if (given.fixed) {
          console.error("archie-viewer: couldn't open the library —", e);
          errorMsg = reason === OFFLINE_LIBRARY ? reason : await libraryFailure(e, given.src);
          if (gone) return;
          phase = "unavailable";
        } else {
          openError = reason || "This file isn’t an Archie library.";
          phase = "empty";
        }
      }
      return;
    }
    // Live source (Q-3): probe the same-origin Studio working store BEFORE the gallery load so an
    // authored exhibit appears with no publish step. Quiet no-op everywhere it can't apply.
    if (!reader.source) { const here = await lookForOwnLibrary(); onownlibrary?.(here || finishIn !== null); }
    // ?src= (ADR-0009): open the hosted library first, then apply the rest of the route. Since
    // Archie-6d85 the src may be a `.archie.zip` OR a published TREE BASE — openLibraryFromSrc
    // dispatches on the extension, so nothing here needs to know which.
    if (route.src) {
      try {
        await openLibraryFromSrc(route.src);
      } catch (e) {
        // A browser says "Failed to fetch" or less. The other reasons are Archie's own words.
        openError = e instanceof Error && !gotNoAnswer(e) ? e.message : await whyNoAnswer(route.src)
          ?? "The library in this link couldn’t be reached. Check your connection, or ask for the link again.";
        phase = "empty";
        return;
      }
    }
    if (await loadAndShow()) return;
    // No library loaded — distinguish "no baked tree" (→ empty hall) from a real failure, and WHICH
    // failure (Archie-a2b9): "offline" gets the connection message; a deploy/data problem ("broken":
    // corrupt JSON / 5xx — or "hosted": the probe read fine yet the load failed, e.g. a wrong-version
    // marker) gets the republish one. One collapsed message here used to blame the reader's connection
    // for a broken deployment.
    const mode = await probeViewerMode();
    if (mode === "portable") phase = "empty";
    else {
      errorMsg = bootErrorMessage(mode);
      phase = "error";
    }
  }

  async function handleFile(file: File) {
    openError = "";
    try {
      await openLibraryFromFile(file);
    } catch (e) {
      // The open seam (untrusted-archive-open-seam) re-throws its zip-bomb-cap / torn-zip /
      // NotAnArchieLibraryError failures as Errors with a user-appropriate message — surface it, same
      // as the ?src= path below, instead of collapsing every reason into one generic line.
      const reason = e instanceof Error ? e.message.replace(/^That file couldn't be opened: t/, "T") : "This file isn’t an Archie library.";
      openError = `“${file.name}” couldn’t be opened. ${reason}`;
      return;
    }
    reader.source = undefined;
    reader.byHand = true;
    finishIn = null; // the library of the file is on the screen
    galleryPlace = galleryStart();
    const start = given ? await given.start(reader.library).catch(() => null) : { view: "gallery" as const };
    route = start ?? { view: "gallery" };
    host.replace({ hash: address(route), state: null });
    if (!(await loadAndShow())) {
      closePortableLibrary();
      openError = `“${file.name}” couldn’t be opened. Choose a file that ends in .archie.zip.`;
      return;
    }
    // A replacement actually arrived, in the place of the chooser. On failure we deliberately stay, so the error
    // sits beside the control that produced it (the embed's failed-`src` pattern, audit V10).
    degradeNotice = start ? "" : pastThisLibrary();
  }

  /**
   * Offer the chooser (portable swap-to-change) WITHOUT discarding what's being read.
   *
   * This used to tear down first — `closePortableLibrary()`, `gallery = null`, `phase = "empty"` — which
   * is what made it a one-way door (audit V1): after the teardown there was nothing to return to, so no
   * Cancel could exist even in principle. ADR-0008 put this affordance in both data modes so a
   * single-exhibit collapse "can't trap the reader"; the mitigation had become the trap.
   *
   * Deferring the close is leak-free: `openPortableLibrary()` calls `closePortableLibrary()` itself before
   * adopting a new fs, so the old zip's blob URLs are revoked exactly when a replacement actually arrives.
   * Abandoning the chooser now costs nothing.
   */
  function openAnother() {
    exhibit?.leaving();
    host.push({ hash: host.read().hash, state: CHOOSER });
    showChooser();
  }
  function showChooser() {
    goingBack = false;
    openError = "";
    keepGalleryScroll();
    galleryPlace.opened = null; // whoever keeps this library comes back from the chooser, not from an exhibit
    choosing = true;
  }

  /** Abandon the chooser and return to the library that was open (no-op in a genuine empty state). */
  function cancelChoosing() {
    if (!canCancelChoosing || goingBack) return;
    goingBack = true;
    host.back();
  }

  onMount(() => {
    void boot().finally(() => {
      onready?.();
      reader.measure(); // the app's page hides the reader until now
    });
    const stopListening = host.listen(sync);
    const links = [on(frame!, "click", followLink), on(frame!, "auxclick", followLink), on(frame!, "contextmenu", offerElsewhere)];
    // V1: Escape dismisses the chooser — the ratified dismissal contract (Archie-389f: Esc ladder, focus
    // return, no close-confirms). Registered at window level because the hall replaces the view rather
    // than layering over it, so there's no scrim element to own the key.
    const onKey = reader.keys((e) => {
      if (e.key === "Escape" && canCancelChoosing) { e.preventDefault(); cancelChoosing(); }
    });
    window.addEventListener("keydown", onKey);
    // Live refresh triggers: tab regains focus (separate-tab flow) OR Studio broadcasts a structural
    // change (side-by-side / instant). Same-origin, so the channel reaches a backgrounded Viewer too.
    const onVisible = () => { if (document.visibilityState === "visible") void refreshLive(); };
    document.addEventListener("visibilitychange", onVisible);
    let bc: BroadcastChannel | undefined;
    if (hasLiveSource && typeof BroadcastChannel !== "undefined") {
      bc = new BroadcastChannel(LIVE_CHANNEL);
      bc.onmessage = (e) => { if ((e.data as { type?: string } | null)?.type === "library-changed") void refreshLive(); };
    }
    return () => {
      gone = true;
      stopListening();
      for (const off of links) off();
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("visibilitychange", onVisible);
      bc?.close();
      dispose();
    };
  });

  // Exhibit↔Library up-nav — only when there is a hall to go up to. From an exhibit that is not listed, it is the way to
  // the one that is.
  const showCrumbs = $derived(
    phase === "ready" && route.view === "exhibit" && gallery !== null && (hasLibraryPage(gallery, host.showUnlisted) || route.slug !== only),
  );
  /** The way to another library, where nothing is above: the gallery, or the one exhibit of a library (ADR-0008). */
  const canOpenAnother = $derived(!showCrumbs && !given?.fixed);
  const crumbs = $derived.by(() => {
    if (route.view !== "exhibit" || !gallery) return [];
    const slug = route.slug; // capture before the closure (TS won't narrow a mutable across it)
    return breadcrumbFor(route, {
      libraryLabel: gallery.library.title ?? "Gallery",
      exhibitTitle: gallery.exhibits.find((e) => e.slug === slug)?.title,
    });
  });

  /** Of the words of the open exhibit, or of the library. */
  const language = $derived(languageOf(route.view === "exhibit" ? exhibit?.facts() : undefined, gallery?.library));

  // The page was built with the name of one place; the reader moves to others without a new page.
  $effect(() => {
    if (phase !== "ready" || !gallery) return;
    const library = gallery.library.title ?? "Gallery";
    const here = crumbs[1]?.label;
    host.title([...new Set([bar?.place, here, library])].filter(Boolean).join(" — ")); // a copy of one exhibit has its name
  });

  // The bar has its room before the library is there, and the row of pages before the exhibit is: else the page moves down
  // when they come. An item has no such row, and most notes open in one.
  const place = $derived(phase === "probing" ? given?.likely ?? route : route);
  const pagesToCome = $derived(place.view === "exhibit" && !place.objectId && !place.noteId);

  // Hidden while the chooser is up: its "Open another library" button is the thing that opened it, and the
  // breadcrumb would offer navigation into a view the chooser is covering.
  const showBar = $derived(phase === "probing" ? place.view === "exhibit" : phase === "ready" && !choosing && (route.view === "exhibit" || !given?.fixed));
</script>

{#snippet another()}<button type="button" class="text-link open-another" aria-label="Open another library" title="Open another library" onclick={openAnother}>Open<span class="which">another library</span></button>{/snippet}

<svelte:window onbeforeprint={() => flushSync(() => (web = host.whole ? null : host.link()))} />
<div class="shell" lang="en" bind:this={frame} use:reader.frame>
{#if web}<p class="web">On the web: {web}</p>{/if}
{#if showBar}
  <!-- The one bar: where the visitor is, the pages of the exhibit, and what can be done from anywhere in it. -->
  <div class="topbar" class:on-paper={place.view !== "exhibit"} class:in-item={!!bar?.up}>
    {#if place.view === "exhibit"}
      {#if crumbs.length > 0}<nav class="crumbs" aria-label="Breadcrumb">
        {#if showCrumbs}<a class="text-link" dir="auto" lang={languageOf(gallery?.library)} href={address(crumbs[0]!.hash)}>{crumbs[0]!.label}</a><span class="sep" aria-hidden="true">›</span>{/if}
        {#if bar?.up}
          <a class="text-link crumb-link" dir="auto" lang={language} href={bar.upHref} onclick={inPlace(bar.up)}>{crumbs[1]?.label}</a>
        {:else}
          <span class="bar-title" dir="auto" lang={language} aria-current="page">{crumbs[1]?.label}</span>
        {/if}
      </nav>{:else}<div class="crumbs"></div>{/if}
      {#if bar?.ready}
        {#if bar.pages.length > 0}
          <nav class="pages" aria-label="Pages of this exhibit">
            {#each bar.pages as page (page.label)}
              <a href={page.href} aria-current={page.here} onclick={page.back && inPlace(page.back)}>{page.label}</a>
            {/each}
          </nav>
        {/if}
        <div class="tools">
          {#if bar.zoom !== null}<ScaleCue {...bar.zoom} />{/if}
          {#if bar.hiddenPanel}
            {#if bar.hiddenPanel.steps}<CanvasStepper {...bar.hiddenPanel.steps} />{/if}
            <button type="button" class="text-link show-panel" onclick={bar.hiddenPanel.show}>Show {bar.hiddenPanel.label}</button>
          {/if}
          {#if bar.search}<button type="button" class="text-link finder-trigger" aria-label="Search notes" title={`Search notes (${shownKeys("⌘K")})`} onclick={bar.search}>Search<span class="in-notes">notes</span></button>{/if}
          <button type="button" class="text-link cite-trigger" aria-label={`Share ${bar.citeKind}`} onclick={bar.cite}>Share</button>
          {#if canOpenAnother && !bar.up}{@render another()}{/if}
        </div>
      {:else if pagesToCome}
        <div class="pages"></div>
      {/if}
    {:else if canOpenAnother}
      <div class="tools">{@render another()}</div>
    {/if}
  </div>
{/if}

<!-- The slug rung's honest arrival line (V3). It lives here because this rung lands on the Gallery, which
     ExhibitView never renders. -->
{#if finishIn && phase !== "probing"}
  <!-- Not also that a link leads past this library: it can lead to one of the exhibits that wait. -->
  <Notice text="Your own exhibits can’t be shown yet, because a change in Studio has not finished. Nothing is lost. Studio finishes it when you open it." link={{ label: "Open Studio", href: finishIn }} />
{:else if degradeNotice && phase === "ready" && !choosing}
  <Notice text={degradeNotice} ondismiss={() => (degradeNotice = "")} />
{/if}

<div class="route" bind:this={routeElement} use:sayLanguage={language}>
{#if phase === "probing"}
  <!-- The page says what is opening, from before this code arrives. The exhibit must wait: a live
       library is not known yet. -->
{:else if phase === "empty" || choosing}
  <!-- `choosing` renders the hall OVER a still-loaded library (V1): gallery, portable fs and route are all
       intact behind it, so oncancel simply stops showing it. -->
  <EmptyHall onfile={handleFile} cold={coldArrival} error={openError} retry={!!reader.source}
             oncancel={canCancelChoosing ? cancelChoosing : undefined} />
{:else if phase === "unavailable"}
  <!-- An offline viewer opens it by itself once it may ask the network. -->
  <div class="unavailable" use:natural>{#if errorMsg === OFFLINE_LIBRARY}<Status error text={errorMsg} />{:else}<Failed text={errorMsg} what="library" from={given?.src} />{/if}</div>
{:else if phase === "error"}
  <Failed text={errorMsg} what="library" />
{:else if route.view === "exhibit"}
  <!-- Lazy ExhibitView: its subtree pulls OpenSeadragon, so it's fetched only on the
       exhibit route, not the gallery landing. The {#key} sits inside :then so switching object/exhibit
       remounts the resolved component WITHOUT re-importing (the dynamic import resolves from cache).
       Canvas/OSD mount is browser-verify-owed. -->
  {#await import("./ExhibitView.svelte")}
    <Status text={OPENING_EXHIBIT} />
  {:then { default: ExhibitView }}
    <!-- Thread the URL-level sub-region/time/section precision (route.ts parses xywh + t + sectionId) so it
         reaches the canvas / MediaPlayer — was dropped here, stranding deep-links at the object's default
         camera/playhead (Phase 3 / 4.2).
         The key is the arrival, not the address: `sync` assigns a new route for every link followed, and
         each one must land. Moving inside an exhibit rewrites the address with replaceState, or goes
         through its `goTo`, and leaves `route` alone, so a key made of the route's parts reads "no change"
         when the reader follows the same link again from somewhere else. -->
    {#key route}
      <ExhibitView
        bind:this={exhibit}
        slug={route.slug}
        page={route.page}
        noteId={route.noteId}
        objectId={route.objectId}
        sectionId={route.sectionId}
        xywh={route.xywh}
        t={route.t}
        compare={route.compare}
        reading={route.reading}
        ondegrade={degradeToGallery}
        {visiting}
      />
    {/key}
  {:catch}
    <Failed part text={EXHIBIT_FAILED} what="exhibit" />
  {/await}
{:else if gallery}
  {#if GalleryLazy.current}
    <GalleryLazy.current {gallery} {imageIndex} bind:place={galleryPlace} scroller={routeElement} arriving={visiting} />
  {:else if GalleryLazy.failed}
    <Failed part text={LIBRARY_FAILED} what="library" />
  {:else}
    <Status text={OPENING_LIBRARY} />
  {/if}
{/if}
</div>
</div>

<style>
/* THE APP FRAME (ADR-0019 layout row, 2026-07-26). The shell is a flex COLUMN and every persistent
     bar is a flow sibling of the routed view, so the canvas's box is bounded by the chrome rather than
     running underneath it. clover-iiif does exactly this — under `Wrapper`'s `"> div"` column rule
     (`Viewer.styled.tsx:125-127`, `:138-141`), `<ViewerHeader>` and `<ViewerContent>` are
     flex siblings (`Viewer/Viewer.tsx:180-184`, `Viewer.styled.tsx:15-22`) — and it is why its header
     can be `background-color: transparent` without a legibility problem: nothing is behind it.
     `min-height: 0` on `.route` is what lets the routed view actually shrink to the space left over
     instead of overflowing it (the default `min-height: auto` on a flex item). */
  /* THE READER'S OWN BOX. Everything below is sized by it and not by the window: `container` is what the
     `@container reader` rules and the cqw and cqh units measure. `contain: layout` makes it the box that
     `position: fixed` counts from, so a dialog covers this reader and not the page around it. Browsers do
     not agree on whether `container-type` alone does that, so it is said here.

     `height`, not `min-height`. A DEFINITE height here is what makes `height: 100%` resolve all the
     way down the chain (`.exhibit` → `.reader` → `.stage` → the canvas); with `min-height` the column
     is content-sized, the percentages resolve to `auto`, and a tall child grows the page instead of
     scrolling inside it. Measured while docking: the narrative's spine (1847px of section cards) took
     `.narrative` to 2239px in an 800px viewport, which pushed the docked chrome bar off the bottom of
     the screen and left the reader scrolling the whole app. */
  .shell { container: reader / size; contain: layout; display: flex; flex-direction: column; height: 100%; }
  /* The routed view gets whatever the bars leave. It is a plain block, not a flex parent: a routed
     component emits SEVERAL root elements (ExhibitView emits its strips and its reader), so a
     `flex: 1` on every child would stretch a status strip to fill the page. Each view fills the row
     with `height: 100%` from its own stylesheet instead.

     `overflow: auto` is for the views that are genuinely TALLER than the row — the gallery wall and the
     object grid are paper columns that scroll. A view sized `height: 100%` fills the row exactly and
     never reaches it. */
  .route { flex: 1 1 auto; min-height: 0; overflow: auto; }

  .topbar {
    flex: none; display: flex; align-items: center; gap: 0 var(--space-6); box-sizing: border-box; min-height: 48px; padding: 0 var(--space-4);
    background: var(--surface-canvas); border-bottom: 1px solid var(--border-canvas);
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm); color: var(--ink-canvas-secondary);
  }
  .topbar.on-paper { background: var(--surface-paper); border-bottom-color: var(--border-paper); }
  .topbar :is(a, button) { min-height: 32px; padding: 0; white-space: nowrap; font-family: inherit; font-size: inherit; }
  .topbar a { display: inline-flex; align-items: center; }
  .crumbs { flex: 0 1 auto; min-width: 0; display: flex; align-items: center; gap: var(--space-2); }
  /* One line each. The exhibit's name gives way first: the way up stays whole unless the library's own
     name is very long. The limit is a part of the bar and not of this row, which is only as wide as its words. */
  .crumbs > * { display: block; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .crumbs > a { display: block; flex: none; max-width: 40cqw; line-height: 32px; }
  .crumbs > .sep { flex: none; }
  .bar-title { color: var(--ink-canvas-primary); }
  .pages { flex: none; display: flex; align-self: stretch; gap: var(--space-4); }
  .pages a { border-block: 2px solid transparent; color: var(--ink-canvas-secondary); text-decoration: none; }
  /* The system's colours make a transparent line visible, so every page would look like this one. */
  @media (forced-colors: active) { .pages a { border-color: Canvas; } .pages a[aria-current] { border-bottom-color: Highlight; } }
  .pages a:hover { color: var(--ink-canvas-primary); }
  .pages a[aria-current] { border-bottom-color: var(--accent); color: var(--ink-canvas-primary); font-weight: 600; }
  .tools { flex: none; display: flex; align-items: center; gap: var(--space-4); margin-left: auto; }
  /* The space before these words: Svelte takes away one that stands at the start of an element. */
  .which, .in-notes { margin-inline-start: 0.3em; }

  @container reader (max-height: 480px) { .topbar { min-height: 36px; } }
  /* A phone (768 px is universalviewer's break between its phone and desktop layouts, ADR-0019): one step up, and the pages in a row of their own. An open item leaves
     that row to the picture: its way up leads to the pages. */
  @container reader (max-width: 767.98px) {
    .topbar { flex-wrap: wrap; column-gap: var(--space-4); }
    .crumbs { flex: 1 1 0; min-height: 32px; gap: var(--space-3); }
    .crumbs .sep, .in-item .crumbs > a { display: none; }
    .crumbs > a::before, .in-item .crumb-link::before { content: "‹" / ""; margin-right: 0.35em; }
    .pages { order: 1; flex: 1 0 100%; min-height: 36px; }
    .pages a { min-height: 36px; }
    .in-item .pages { display: none; }
    /* The way to another library stands beside the pages: the name of the exhibit needs its room. */
    .topbar:not(.on-paper) .tools:has(.open-another) { display: contents; }
    .pages:has(~ .tools .open-another) { flex: 1 0 auto; }
    .topbar:not(.on-paper) .open-another { order: 1; }
    .topbar:not(.on-paper) .which, .in-notes { display: none; }
  }
  /* A phone on its side, or 200 % zoom: the height is scarce, so all of it is one row. */
  @container reader (min-width: 560px) and (max-width: 767.98px) and (max-height: 480px) {
    .topbar { flex-wrap: nowrap; }
    .pages { order: 0; flex: none; min-height: 32px; }
    .pages a { min-height: 32px; }
  }

  .unavailable { display: grid; min-height: 100%; }

  /* The gallery's ground is the paper's, and the links on it take the ink that is tuned for it. */
  .topbar.on-paper .open-another { color: var(--accent-2-paper); }
  .topbar.on-paper .open-another:hover { color: var(--accent-2-paper-hover); }

  /* On paper nothing scrolls, and a browser cannot break a box that does: it prints what fits on one sheet. So everything
     stands in the flow at its whole length, also in the page of somebody else. */
  .web { display: none; }
  @media print {
    .shell { display: block; height: auto; container-type: inline-size; contain: none; }
    .route { overflow: visible; }
    .topbar { display: none; }
    .route :global(:is(.exhibit, .item-screen)) { display: block; height: auto; }
    .web { display: block; margin: 0 0 var(--space-2); font-size: var(--text-ui-sm); overflow-wrap: anywhere; }
  }
</style>
