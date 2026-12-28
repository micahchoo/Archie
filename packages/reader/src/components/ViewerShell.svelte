<script lang="ts">
  // One reader — "one smart hall". Reads the place its host is at, routes to the Gallery / an ExhibitView /
  // the empty hall, and follows the host when that place changes. Two data sources
  // behind one shell (ADR-0008): HOSTED (baked tree, fetched) auto-detected by presence; PORTABLE (an
  // opened `.archie.zip`). Mode is detected at boot: try to load a library; on "no baked tree" (404)
  // show the empty hall; a `?src=` (ADR-0009) opens a hosted zip first.
  // It fills the element that it is mounted in, and takes nothing from the page around that but `host`.
  import { flushSync, onMount, setContext } from "svelte";
  import { on } from "svelte/events";
  import { parseRoute, breadcrumbFor, shouldRenderGalleryFromJson, LIVE_CHANNEL, type ViewerRoute, type ExhibitsJson, type ImageIndex } from "@render/core";
  import { CITE_GALLERY, type GalleryRef } from "../cite-context.js";
  import { bootErrorMessage, OFFLINE_LIBRARY, type HomeLibrary } from "../published.js";
  import type { GivenLibrary } from "../given-library.js";
  import type { ReaderHost } from "../reader-host.js";
  import { createReader, provideReader } from "../reader.svelte.js";
  import { stepObjectId } from "../exhibit-nav.js";
  import CanvasStepper from "./CanvasStepper.svelte";
  import type { NavUnit } from "../product-copy.js";
  import Gallery from "./Gallery.svelte";
  import { galleryStart } from "../gallery-view.js";
  // ExhibitView is imported LAZILY in the exhibit-route block below — its subtree (Reader/NarrativeReader →
  // @render/svelte → @render/mount/read) pulls OpenSeadragon, which the gallery landing does not need.
  // Static-importing it here forced that chunk onto the highest-traffic page.
  import Status from "@render/svelte/Status.svelte";
  import { EXHIBIT_FAILED, OPENING_EXHIBIT } from "../status-copy.js";
  import EmptyHall from "./EmptyHall.svelte";

  let { host, home, given, onready, onownlibrary, siteAddressMismatch = false }: {
    host: ReaderHost;
    /** The site's own libraries, for the reader that is the site's page. */
    home?: HomeLibrary;
    /** The library that the page opens itself. */
    given?: GivenLibrary | undefined;
    /** There is something to show: the library, the empty hall, or what went wrong. */
    onready?: () => void;
    /** Whether this browser's own Studio library is in the gallery. Not told for a library from a link. */
    onownlibrary?: (here: boolean) => void;
    /** The site is not at the address that it was published for. */
    siteAddressMismatch?: boolean;
  } = $props();
  // svelte-ignore state_referenced_locally -- a reader has one host for its life
  const reader = provideReader(createReader(host, home));
  const {
    loadGallery, loadImageIndex, probeViewerMode, openLibraryFromSrc, openLibraryFromFile, closePortableLibrary,
    hasLiveSource, initLiveSource, isPortable, openExhibitWasReplaced, dispose,
  } = reader.library;
  const { address, natural, reload } = reader;
  let route = $state<ViewerRoute>({ view: "gallery" });
  let gallery = $state<ExhibitsJson | null>(null);
  let imageIndex = $state<ImageIndex | null>(null); // ADR-0023 wall source; null → Gallery hides the wall
  // Expose the loaded gallery to the cite-card layer (ProseCites) without prop-drilling — a getter ref
  // so consumers re-derive as the library loads. See cite-context.ts.
  setContext(CITE_GALLERY, { get value() { return gallery; } } satisfies GalleryRef);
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
  // inside ExhibitView (`arrivalMessage`), but a bad SLUG degrades to the Gallery — which ExhibitView never
  // renders — so the notice for that rung has to live up here, or it can't be shown at all.
  let degradeNotice = $state("");

  // Object-nav carousel snapshot lifted up from ExhibitView (dba2): the center zone of the persistent top
  // bar. `selectedObjectId` stays owned by ExhibitView; this only reflects it + calls back to navigate.
  // null whenever the carousel shouldn't show (gallery, grid overview, narrative, single object).
  // `toOverview` (R2): the Exhibit breadcrumb's "natural start" is the OVERVIEW for a
  // multi-object exhibit. Object selection is component-local (un-routed by design), so the exhibit
  // crumb can't navigate by hash (it'd point at the current hash → no hashchange → no-op). ExhibitView
  // hands up a reset callback instead; present only while an object is open within a multi-object exhibit.
  type CarouselNav = { unit: NavUnit; siblings: { id: string; label: string }[]; currentId: string; navigate: (id: string) => void; toOverview?: () => void };
  let carousel = $state<CarouselNav | null>(null);

  let galleryPlace = $state(galleryStart());
  let frame = $state<HTMLElement>();
  let routeElement = $state<HTMLElement>();
  let exhibit = $state<{ goTo: (next: ViewerRoute) => boolean; openCanvas: () => string | null }>();
  /** Call before anything takes the gallery off the page: after that, its scroll position is gone. */
  function keepGalleryScroll() {
    if (phase === "ready" && route.view === "gallery" && !choosing && routeElement) galleryPlace.scrollTop = routeElement.scrollTop;
  }

  const PAST_THIS_LIBRARY = "That link leads past what this library holds — showing the library instead";

  /** The page around the reader opens a place in it. `null`: its link leads past what the library holds. */
  export function arrive(place: ViewerRoute | null) {
    if (phase !== "ready") return;
    const hash = address(place ?? { view: "gallery" });
    if (hash !== host.read().hash) host.push({ hash, state: null });
    // Always as an arrival: to match a link from another program, every exhibit may have been opened, and then
    // the pictures of the one on the screen are gone.
    keepGalleryScroll();
    choosing = false;
    land(place);
  }

  function land(place: ViewerRoute | null) {
    route = place ?? { view: "gallery" };
    degradeNotice = place ? "" : PAST_THIS_LIBRARY;
  }

  /** The IIIF identifier of the item that is on the screen. Null while none is. */
  export const openCanvas = (): string | null => (phase === "ready" && !choosing ? exhibit?.openCanvas() ?? null : null);

  function sync() {
    const next = parseRoute(host.read().hash);
    // A source change replaces the entire library session. A new start also cancels everything that is
    // under way, and makes Back use exactly the same path as a copied address.
    if (next.src !== reader.source) { host.restart(); return; }
    degradeNotice = ""; // a fresh navigation supersedes any previous degrade announcement
    if (exhibit?.goTo(next)) return;
    keepGalleryScroll();
    route = next;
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
    host.push({ hash, state: null });
    sync();
  }

  // Cold-arrival (§96): a deep-link to an exhibit/note landed, but no library is open here.
  const coldArrival = $derived(phase === "empty" && route.view === "exhibit" && !reader.source);

  /** A library is available (hosted tree or an opened zip) — load the gallery + collapse if single. */
  async function loadAndShow(): Promise<boolean> {
    try {
      const g = await loadGallery();
      gallery = g;
      // ADR-0023 wall source — fire-and-forget so the landing (esp. the single-exhibit collapse below)
      // never waits on images.json; the wall populates reactively when it resolves, null → cards-only.
      void loadImageIndex().then((i) => (imageIndex = i));
      // Single-exhibit collapse: a lone exhibit → land straight in it.
      if (route.view === "gallery" && !shouldRenderGalleryFromJson(g) && g.exhibits[0]) {
        route = { view: "exhibit", slug: g.exhibits[0].slug };
      }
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
  // load lives in ExhibitView; it calls this on a load failure instead of rendering its error state.
  function degradeToGallery() {
    const exhibits = gallery?.exhibits ?? [];
    if (exhibits.length === 1 && exhibits[0]) {
      // One-exhibit library: a bad slug can only have meant the single real exhibit — land in it.
      route = { view: "exhibit", slug: exhibits[0].slug };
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
        await initLiveSource();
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
    if (route.view === "exhibit") import("./ExhibitView.svelte").catch(() => {});
    if (given && !given.open) { phase = "empty"; return; }
    if (given?.open) {
      try {
        await given.open(reader.library);
        const start = await given.start(reader.library);
        host.replace({ hash: address(start ?? { view: "gallery" }), state: null });
        land(start);
        if (!(await loadAndShow())) throw new Error("This file isn’t an Archie library.");
      } catch (e) {
        if (gone) return;
        const reason = e instanceof Error ? e.message : "";
        if (given.fixed) {
          console.error("archie-viewer: couldn't open the library —", e);
          errorMsg = reason === OFFLINE_LIBRARY ? reason : "This library can’t be shown right now.";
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
    if (!reader.source) { const here = await initLiveSource(); onownlibrary?.(here); }
    // ?src= (ADR-0009): open the hosted library first, then apply the rest of the route. Since
    // Archie-6d85 the src may be a `.archie.zip` OR a published TREE BASE — openLibraryFromSrc
    // dispatches on the extension, so nothing here needs to know which.
    if (route.src) {
      try {
        await openLibraryFromSrc(route.src);
      } catch (e) {
        // A browser says "Failed to fetch" or less, and only as a TypeError. The other reasons are Archie's own words.
        openError = e instanceof Error && !(e instanceof TypeError) ? e.message
          : "The library in this link couldn’t be reached. Check your connection, or ask for the link again.";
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
    galleryPlace = galleryStart();
    const start = given ? await given.start(reader.library).catch(() => null) : { view: "gallery" as const };
    route = start ?? { view: "gallery" };
    host.replace({ hash: address(route), state: null });
    if (!(await loadAndShow())) {
      closePortableLibrary();
      openError = `“${file.name}” couldn’t be opened. Choose a file that ends in .archie.zip.`;
      return;
    }
    // A replacement actually arrived — leave the chooser. On failure we deliberately stay, so the error
    // sits beside the control that produced it (the embed's failed-`src` pattern, audit V10).
    choosing = false;
    degradeNotice = start ? "" : PAST_THIS_LIBRARY;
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
    openError = "";
    keepGalleryScroll();
    galleryPlace.opened = null; // whoever keeps this library comes back from the chooser, not from an exhibit
    choosing = true;
  }

  /** Abandon the chooser and return to the library that was open (no-op in a genuine empty state). */
  function cancelChoosing() {
    if (!canCancelChoosing) return;
    choosing = false;
    openError = "";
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

  // Exhibit↔Library up-nav — only when a gallery exists to return to (not when collapsed to one exhibit).
  const showCrumbs = $derived(
    phase === "ready" && route.view === "exhibit" && gallery !== null && shouldRenderGalleryFromJson(gallery),
  );
  const crumbs = $derived.by(() => {
    if (route.view !== "exhibit" || !gallery) return [];
    const slug = route.slug; // capture before the closure (TS won't narrow a mutable across it)
    return breadcrumbFor(route, {
      libraryLabel: gallery.library.title ?? "Gallery",
      exhibitTitle: gallery.exhibits.find((e) => e.slug === slug)?.title,
    });
  });

  // The page was built with the name of one place; the reader moves to others without a new page.
  $effect(() => {
    if (phase !== "ready" || !gallery) return;
    const library = gallery.library.title ?? "Gallery";
    const here = crumbs[1]?.label;
    host.title(here ? `${here} — ${library}` : library);
  });

  // The three-zone bar shows whenever a library is loaded (same gate as the old open-another chrome).
  // Hidden while the chooser is up: its "Open another library" button is the thing that opened it, and the
  // breadcrumb would offer navigation into a view the chooser is covering.
  const showBar = $derived(phase === "ready" && !choosing && (route.view === "exhibit" || !given?.fixed));
  // Where the open item is among its siblings, for the bar's stepper. Below 0 there is nothing to step.
  const itemIdx = $derived(carousel ? carousel.siblings.findIndex((s) => s.id === carousel!.currentId) : -1);
</script>

<!-- The persistent top bar (dba2): ONE thin three-zone bar over the dark table — left = breadcrumb /
     "Back to Exhibit", center = object carousel (lifted out of Reader so it no longer occludes the image
     top-center), right = "Open another library" (the way out where nothing is above: the gallery, or the
     exhibit that a library opens straight into — hosted OR portable, ADR-0008). The
     chrome recedes — the image is the star. -->
<!-- Origin-drift badge renders UNGATED (review r8): the worst drift case — the old host gone,
     the library failing to load — is exactly when it must still surface. -->
<div class="shell" bind:this={frame} use:reader.frame>
{#if siteAddressMismatch}
  <span class="drift" title="This site is loading from a different web address than the one it was published for, so share links and link previews won’t work. The exhibits still read fine here; whoever published this site can fix the links by publishing again from its current address.">Site address mismatch</span>
{/if}

{#if showBar}
  <div class="topbar" class:on-paper={route.view !== "exhibit"}>
    <div class="zone left">
      {#if showCrumbs}
        <nav class="crumbs" aria-label="Breadcrumb">
          {#each crumbs as c, i (c.hash)}
            {#if i > 0}<span class="sep">›</span>{/if}
            {#if c.level === "exhibit" && carousel?.toOverview}
              <!-- R2: in a multi-object exhibit viewing an object, the Exhibit crumb returns to the
                   OVERVIEW (its natural start). Selection is un-routed, so reset via the lifted callback
                   rather than an href that points at the current hash (which would no-op). -->
              <button type="button" class="text-link crumb-link" onclick={() => carousel?.toOverview?.()}>{c.label}</button>
            {:else if c.level === "exhibit"}
              <!-- Not a test against the address: a hosted library adds ?src= to it, and an item link keeps
                   its item after the reader goes up. -->
              <span class="bar-title" aria-current="page">{c.label}</span>
            {:else}
              <a class="text-link" href={address(c.hash)}>{c.label}</a>
            {/if}
          {/each}
        </nav>
      {:else if route.view === "exhibit" && crumbs.length > 1}
        <!-- Single-exhibit library: no breadcrumb (nothing above to return to), so the only overview route
             lived inside the collapsible sidebar — collapse it and you were stranded on an object (#5). The
             bar now guarantees it: in an object → "Back to Exhibit"; at the overview → the exhibit's name. -->
        {#if carousel?.toOverview}
          <button type="button" class="text-link crumb-link" onclick={() => carousel?.toOverview?.()}>← Back to Exhibit</button>
        {:else}
          <span class="bar-title">{crumbs[1]?.label}</span>
        {/if}
      {/if}
    </div>
    {#if carousel && itemIdx >= 0}
      {@const { unit, siblings, currentId, navigate } = carousel}
      <CanvasStepper {unit} index={itemIdx} total={siblings.length}
        prevLabel={siblings[itemIdx - 1]?.label} nextLabel={siblings[itemIdx + 1]?.label}
        onstep={(delta) => { const id = stepObjectId(siblings, currentId, delta); if (id) navigate(id); }} />
    {:else if !showCrumbs && !given?.fixed}
      <div class="zone">
        <button class="text-link open-another" onclick={openAnother}>Open another library</button>
      </div>
    {/if}
  </div>
{/if}

<!-- The slug rung's honest arrival line (V3). Mirrors ExhibitView's `arrivalMessage` chrome in wording and
     dismissibility, but lives here because this rung lands on the Gallery, which ExhibitView never renders. -->
{#if degradeNotice && phase === "ready" && !choosing}
  <div class="degrade" role="status">
    <span class="seal" aria-hidden="true">⚐</span>
    <span>{degradeNotice}</span>
    <button type="button" class="text-link dismiss" onclick={() => (degradeNotice = "")}>Dismiss</button>
  </div>
{/if}

<div class="route" bind:this={routeElement}>
{#if phase === "probing"}
  <!-- The page says what is opening, from before this code arrives. The exhibit must wait: a live
       library is not known yet. -->
{:else if phase === "empty" || choosing}
  <!-- `choosing` renders the hall OVER a still-loaded library (V1): gallery, portable fs and route are all
       intact behind it, so oncancel simply stops showing it. -->
  <EmptyHall onfile={handleFile} cold={coldArrival} error={openError} retry={reader.source ? reload : undefined}
             oncancel={canCancelChoosing ? cancelChoosing : undefined} />
{:else if phase === "unavailable"}
  <div class="unavailable" use:natural><p role="alert">{errorMsg}</p></div>
{:else if phase === "error"}
  <Status error text={errorMsg} action={reload} />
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
        noteId={route.noteId}
        objectId={route.objectId}
        sectionId={route.sectionId}
        xywh={route.xywh}
        t={route.t}
        onnav={(n) => (carousel = n)}
        ondegrade={degradeToGallery}
      />
    {/key}
  {:catch}
    <Status error text={EXHIBIT_FAILED} action={reload} />
  {/await}
{:else if gallery}
  <Gallery {gallery} {imageIndex} bind:place={galleryPlace} scroller={routeElement} />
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

  /* Persistent top bar (dba2) — ONE thin three-zone bar; chrome recedes, the image is the star.
     DOCKED (2026-07-26): it used to be `position: fixed` over the canvas, which is what made the
     `--topbar-h` clearance token and the `--scrim-top` wash necessary. Both retired with it — a bar
     that owns its own row needs no reservation from anything below it and no scrim to be legible over
     an arbitrary image, because there is no image beneath it. */
  .topbar {
    flex: none;
    display: grid; grid-template-columns: minmax(0, 1fr); grid-auto-flow: column; align-items: center;
    padding: var(--space-3) var(--space-4); gap: var(--space-3);
    background: var(--surface-canvas); border-bottom: 1px solid var(--border-canvas);
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm);
  }
  .topbar.on-paper { background: var(--surface-paper); border-bottom-color: var(--border-paper); }
  .topbar .zone { display: flex; align-items: center; }

  /* Breadcrumb — understated; the way back up. Amber (--accent-2) hover (the secondary
     signal for links/up-nav) keeps the rationed emerald free for the one focal action. */
  .crumbs { flex: 1; min-width: 0; display: flex; align-items: baseline; gap: var(--space-2); }
  /* One line each. The exhibit's name gives way first: the way up stays whole unless the library's own
     name is very long. */
  .topbar .left :is(a, button, .bar-title) {
    min-width: 0; padding: var(--space-2) 0;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .crumbs > a:first-child { flex: none; max-width: 60%; }
  .crumbs .sep { color: var(--ink-canvas-muted); }
  /* The Exhibit crumb in a multi-object object view is a button (resets selection → overview); it and the
     anchor crumbs both carry .text-link so they read identically to each other AND differ from the inert
     text beside them. They used to paint --ink-canvas-secondary — the same token as .bar-title below,
     which is explicitly non-interactive and occupies the SAME slot in this bar. */
  /* Single-exhibit orientation label where the breadcrumb would be — quiet, non-interactive (the name,
     not a link, since there's nothing above to return to). */
  .bar-title { color: var(--ink-canvas-secondary); font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm); }

  /* The slug rung's arrival line (V3). Shares the accent-2 left rule with ExhibitView's `.arrival`; takes
     paper ink because it sits on the Gallery, not over a canvas. */
  .degrade {
    /* DOCKED (2026-07-26). It was `position: fixed` and had already been moved twice to dodge whatever
       it landed on — first the "Archie Library" title, then the gallery's search field. That chase is
       what a flow row ends: it takes its own strip under the bar and there is nothing left to collide
       with, on either surface family. */
    flex: none;
    display: flex; align-items: center; gap: var(--space-3);
    padding: var(--space-3) var(--space-4);
    background: var(--surface-paper-card); color: var(--ink-paper-primary);
    border: none; border-left: 3px solid var(--accent-2);
    border-radius: var(--radius-md);
    font-family: var(--font-body), sans-serif; font-size: 0.8125rem;
  }
  .degrade .seal { color: var(--accent-2); }
  .degrade .dismiss { font-size: var(--text-ui-xs); text-transform: uppercase; letter-spacing: 0.08em; }

  .unavailable { display: grid; place-items: center; box-sizing: border-box; min-height: 100%; padding: var(--space-6); text-align: center; font-family: var(--font-body), sans-serif; font-size: var(--text-lede); color: var(--ink-canvas-primary); background: var(--surface-canvas); }
  .unavailable p { margin: 0; }

  .drift {
    /* DOCKED (2026-07-26) — the FIRST row of the shell, above the bar. Its whole history is a tour of
       corners it had to be evicted from for stealing someone's click (top-right = the bar's "Open
       another library"; bottom-right = the sidebar object nav). A persistent alert about a broken
       config has no business floating over a reading surface at all; it gets a strip. */
    flex: none; align-self: center;
    margin-top: var(--space-2); padding: 4px var(--space-2);
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-xs); font-weight: 500;
    text-transform: uppercase; letter-spacing: 0.14em;
    color: var(--semantic-error);
    border: 1px solid var(--border-canvas-emphasis);
    border-radius: var(--radius-sm);
    background: var(--surface-canvas-raised);
  }
  /* Chrome + resting underline from .text-link. It kept the uppercase/0.14em eyebrow recipe — the same
     one the INERT "GALLERY · N EXHIBITS" label uses — painted in --ink-canvas-secondary, so the only
     action in this corner of the bar read as a caption. The tracking stays; the link ink is what tells
     you it does something. */
  .open-another {
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-xs);
    text-transform: uppercase; letter-spacing: 0.14em;
    padding: var(--space-2) 0; /* 24px+ hit box (Fitts) */
  }

  @container reader (min-width: 768px) {
    .topbar:has(:global(.canvas-nav)) { grid-template-columns: minmax(0, 1fr) auto 1fr; } /* the stepper is centred */
  }
  /* A phone (the `narrow` break of reader.svelte.ts): the way up reads as "back". */
  @container reader (max-width: 767.98px) {
    .crumbs > a:first-child::before { content: "‹ " / ""; }
    .crumbs .sep { display: none; }
    .crumbs { gap: var(--space-4); }
    .topbar :global(.canvas-nav) { gap: 0; padding-inline: 0; } /* room for the exhibit's name */
  }

  /* Over the gallery wall (light) the bar's canvas inks fail contrast (axe: 2.1) — swap the quiet
     chrome to paper inks; the bar's own background is paper on the gallery and canvas on an exhibit, so
     its ink follows. */
  /* The LINKS keep link ink here (the paper-tuned amber), or this rule would out-specify .text-link and
     silently undo the affordance on the gallery wall. Only the inert .bar-title takes the quiet ink. */
  .topbar.on-paper .crumbs a,
  .topbar.on-paper .crumbs .crumb-link,
  .topbar.on-paper .open-another { color: var(--accent-2-paper); }
  .topbar.on-paper .crumbs a:hover,
  .topbar.on-paper .crumbs .crumb-link:hover,
  .topbar.on-paper .open-another:hover { color: var(--accent-2-paper-hover); }
  .topbar.on-paper .bar-title { color: var(--ink-paper-secondary); }
  .topbar.on-paper .crumbs .sep { color: var(--ink-paper-muted); }
</style>
