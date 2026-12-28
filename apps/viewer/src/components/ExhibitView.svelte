<script module lang="ts">
  // The thumbnail width each exhibit's strip uses, by slug. It lives outside the component because the
  // shell remounts this view when a link changes the hash, and the browser's cache outlives that.
  const stripWidths = new Map<string, number>();

  /** The first surface to draw an exhibit's thumbnails decides; later calls return that answer. */
  function stripWidthFor(slug: string, wanted: number): number {
    const width = stripWidths.get(slug) ?? wanted;
    stripWidths.set(slug, width);
    return width;
  }
</script>

<script lang="ts">
  import { useViewerAddress } from "../viewer-address-context.js";
  const address = useViewerAddress();
  // Exhibit-layout orchestrator (v1: Single + Grid + Narrative). Loads the exhibit from the PUBLISHED
  // form (published.ts: publish → read back as a consumer) — so the Viewer renders what the publish
  // pipeline emits. The layout DECISION comes from `@render/core` `resolveLayout`: sections ⇒
  // narrative; >1 object ⇒ grid; else single.
  import { onMount } from "svelte";
  import { fade } from "svelte/transition";
  import {
    resolveLayout, selectorOf, asExhibitId,
    logicalIdOf, citationFor, encodeContentState,
    type Exhibit, type LayoutDescriptor, type RightsFields, type W3CAnnotation, type ViewerRoute,
  } from "@render/core";
  import { loadPublishedExhibit, type PublishedExhibit } from "../published.js";
  import { canvasIdFor } from "../published-base.js";
  import { flattenNotes, locate, noteById } from "../note-tree.js";
  import { createReadingSession } from "../reading-session.svelte.js";
  import { resolveSectionIndex } from "../section-landing.js";
  import { narrow } from "../stacked.js";
  import ObjectGrid from "./ObjectGrid.svelte";
  import Filmstrip from "./Filmstrip.svelte";
  import { lazyComponent } from "../lib/lazy.svelte.js";

  // LAZY, not static — see lib/lazy.svelte.ts. These four are the app's whole heavy tail
  // (OpenSeadragon + pixi in Reader, wavesurfer in MediaPlayer, minisearch in SearchOverlay), and
  // every one of them is already behind an `{#if}`. Importing them statically put 302 KB gz of
  // canvas engine on a page that shows a grid of cards. An `{#if}` gates rendering; only a dynamic
  // import() gates the download.
  const ReaderLazy = lazyComponent(() => import("./Reader.svelte"));
  const NarrativeReaderLazy = lazyComponent(() => import("./NarrativeReader.svelte"));
  const MediaPlayerLazy = lazyComponent(() => import("./MediaPlayer.svelte"));
  const SearchOverlayLazy = lazyComponent(() => import("./SearchOverlay.svelte"));
  const CitePanelLazy = lazyComponent(() => import("./CitePanel.svelte"));
  const ReadingWallTextLazy = lazyComponent(() => import("./ReadingWallText.svelte"));
  import { foundItems, stepObjectId } from "../exhibit-nav.js";
  import { addItemEntry, gridHere, itemFrom, keepGrid, type GridPlace } from "../exhibit-place.js";
  import type { NavUnit } from "../product-copy.js";

  // `onnav` (dba2): publishes the object-nav snapshot up to ViewerShell, which renders the carousel in
  // the persistent top bar. `selectedObjectId` stays the source of truth here; ViewerShell only reflects
  // it. Emits null whenever the carousel shouldn't show (grid overview, narrative, single object).
  let { slug, noteId, objectId, sectionId, xywh, t, onnav, ondegrade }: {
    slug: string;
    noteId?: string;
    /** Object-cite arrival (#/<slug>/o/<id>, ADR-0018) — land on the whole Object, not the grid. */
    objectId?: string;
    /** Section-cite arrival (#/<slug>/s/<id>, ADR-0021) — land the narrative spine on a Section (4.6). */
    sectionId?: string;
    /** Sub-region fragment off a note deep-link (#/<slug>/a/<id>?xywh=…) — fits the camera to that region
     *  rather than the note's default mark bounds (Phase 3 / 4.2). */
    xywh?: string;
    /** Temporal offset off a note deep-link (#/<slug>/a/<id>?t=…) — seeks a recording to that moment,
     *  PAUSED (section-142), on landing (Phase 3 / 4.2 + 4.7). */
    t?: string;
    onnav?: (
      nav: { unit: NavUnit; siblings: { id: string; label: string }[]; currentId: string; navigate: (id: string) => void; toOverview?: () => void } | null,
    ) => void;
    /** Slug-level degrade-upward (Phase 3 / 4.3): a load failure (slug absent from the library) calls this
     *  so the shell falls back to the Gallery / the single exhibit. */
    ondegrade: () => void;
  } = $props();

  let status = $state<"loading" | "ready">("loading");
  let data = $state<PublishedExhibit | null>(null);
  let layout = $state<LayoutDescriptor | null>(null);
  let selectedObjectId = $state<string | null>(null);
  let arrivedNote = $state<string | null>(null); // deep-link target id (land-in-context)
  let arrivedRegion = $state<string | null>(null); // xywh sub-region off the note link → camera fit (4.2)
  // The live locus reported UP by the reader islands (Archie-99b1) — distinct from the `arrived*`
  // props, which are the one-shot DEEP-LINK seeds. These track what the reader is looking at NOW.
  let locusNote = $state<string | null>(null); // raw published note id (converted to logical for the address)
  let locusSection = $state<string | null>(null);
  let locusRegion = $state<string | null>(null);
  let locusTime = $state<string | null>(null);
  let chromeVisible = $state(false); // cold-arrival chrome (§124), fades after a few seconds
  let linkMissing = $state(false); // the deep-linked note resolved to no owner (tombstoned cite) — be honest (#8)
  // Object-announce (4.4): an #/<slug>/o/<id> deep-link whose object isn't in the exhibit used to degrade
  // to the overview SILENTLY. Surface the honest "couldn't find that" chrome, exactly like the note path.
  let objectMissing = $state(false);
  // Section landing (4.6): a #/<slug>/s/<id> cite resolves to a spine index here (floored to range); a
  // miss raises the arrival chrome honestly. null = no section cite / unresolved.
  let arrivedSection = $state<number | null>(null);
  let sectionMissing = $state(false);

  // The reading session (reading-session.svelte.ts) owns all Reading state; the address/locus coupling and
  // the navigation state stay here. `data` is read through a closure so the session's derivations
  // track the exhibit filling in on mount. The wall-text threshold machine is the session's own:
  // raised on first entry per visit via the legend radios; NEVER by the A0 note-arrival seam (the
  // note is the destination — `arriveAtNote` assigns `activeReading` directly, bypassing
  // `openReading`, by design).
  // svelte-ignore state_referenced_locally -- initial-capture is the contract: `slug` is fixed for a
  // mounted exhibit (the shell re-keys ExhibitView per route); it only scopes the wall-text seen key.
  const reading = createReadingSession({ slug, data: () => data });
  // Grid-index escape (ADR-0016 keystone): when a narrative LEADS, the object grid stays reachable BEHIND
  // it as an index (§137 precision-in/escape-out; §223 anti-trap) — not a dead-end takeover. `narrativeIndex`
  // opens that grid over the read; `indexObjectId` is an object opened FROM the index (its own Reader).
  let narrativeIndex = $state(false);
  let indexObjectId = $state<string | null>(null);
  // Filmstrip (Phase 4): the shared bottom thumbnail strip. Collapsed by default in the narrative (the
  // authored read stays primary, plan :23); expanded elsewhere. Per-session component state (a user's
  // open/closed choice holds while this exhibit is open) — the default is set once the layout resolves.
  let filmstripCollapsed = $state(false);

  // Finder overlay (Q-3/Q-4): the ONE mode-independent discovery surface, mounted here so it works in
  // grid AND narrative exhibits. `finderTag` pre-scopes it as a facet when a tag chip opened it; null =
  // opened cold from the chrome affordance / accelerator. The overlay is a PURE finder — selecting a
  // result routes through arriveAtNote (the A0 seam), so it never mutates canvas/reading state itself.
  const hasNotes = $derived(!!data && flattenNotes(data).length > 0); // without notes there is nothing to find
  let finderOpen = $state(false);
  let finderTag = $state<string | null>(null);
  // The grid leaves the page while an item is open, so its search is kept here. `walkQuery` is the search
  // that the open item was found with: Previous and Next go through what it found.
  let itemQuery = $state(gridHere()?.query ?? itemFrom() ?? "");
  let walkQuery = $state(itemFrom() ?? "");
  // The cards that the grid comes back to: see ObjectGrid.
  let cameBack = $state<{ opened?: GridPlace["opened"]; last?: string | undefined }>({ opened: gridHere()?.opened, last: gridHere()?.opened?.id });
  function search(query: string) {
    itemQuery = query;
    if (gridHere()) keepGrid({ query }); // a visitor who came back to the grid now looks for something else
  }
  function openFinder(tag: string | null = null) { finderTag = tag; finderOpen = true; }

  onMount(async () => {
    try {
      const d = await loadPublishedExhibit(slug);
      const secs = d.sections; // narrative spine round-tripped from the published manifest
      const exhibit: Exhibit = {
        id: asExhibitId(`ex-${slug}`), slug, title: d.title, objects: d.objects,
        ...(secs.length ? { sections: secs } : {}),
        ...(d.summary !== undefined ? { summary: d.summary } : {}),
      };
      const l = resolveLayout(exhibit); // sections ⇒ narrative; >1 object ⇒ grid; one ⇒ single
      data = d;
      layout = l;
      // Collapsed where the authored read leads, and where the strip's height comes out of a small screen.
      filmstripCollapsed = l.type === "narrative" || narrow.current;
      // Narrative owns its own object model (indexObjectId / the spine's internal activeIndex) — seeding
      // selectedObjectId here (as grid/single do) would make an AV objects[0] hijack the top-level
      // `isAV && activeData` branch before the narrative branch is ever reached (MF-2: dead-end trap,
      // no onback/siblings wired for that branch). Narrative gets null, same as grid.
      selectedObjectId = l.type === "grid" || l.type === "narrative" ? null : (l.objects[0]?.id ?? null);
      // A reload in the item list of a story.
      if (l.type === "narrative" && !objectId && !noteId && gridHere()) narrativeIndex = true;
      // Object-cite arrival (#/<slug>/o/<id>, ADR-0018): land on the whole Object, not the overview/spine.
      // A narrative layout ignores selectedObjectId (it renders the spine), so open the object FROM the
      // index instead (indexObjectId → its own Reader); grid/single consume selectedObjectId.
      if (objectId) {
        if (l.objects.some((o) => o.id === objectId)) {
          if (l.type === "narrative") indexObjectId = objectId;
          else selectedObjectId = objectId;
        } else {
          // Object-announce (4.4): the cited object isn't in the exhibit — degrade to the overview, but
          // SAY SO (the note path's honest "couldn't find that" chrome), never silently.
          objectMissing = true;
          announceMiss();
        }
      }

      // Section-cite arrival (#/<slug>/s/<id>, ADR-0021 / 4.6): floor an out-of-range target to the
      // nearest valid section; an unknown id raises the chrome honestly. Only meaningful for a spine.
      if (sectionId && secs.length) {
        const idx = resolveSectionIndex(sectionId, secs);
        if (idx !== null) arrivedSection = idx;
        else {
          sectionMissing = true;
          announceMiss();
        }
      }
      status = "ready";

      // deep-link arrival (§82/§124): the shell parses #/<slug>/a/<id> and passes the note id here
      // (the hash is slug-qualified now, so ExhibitView no longer reads location.hash itself). Same
      // path the search overlay (Q-4) and keyboard index activation (Q-5) take — see arriveAtNote.
      // The xywh sub-region (4.2) rides along so the camera fits the cited region, not the note's bounds.
      if (noteId && arriveAtNote(noteId, xywh)) {
        chromeVisible = true;
        setTimeout(() => (chromeVisible = false), 6000);
      }
    } catch {
      // Slug-level degrade-upward (4.3): a load failure (most commonly a slug absent from the library →
      // readExhibitTree 404) hands UP to the shell, which falls back to the Gallery / single exhibit,
      // never a dead full-screen error.
      ondegrade();
    }
  });

  /**
   * V4 (Archie-4635): a missed target degraded the VIEW but left the dead address in the bar — so a reader
   * who copied the URL propagated the broken link they'd just been rescued from, and every reload re-fired
   * the notice. Normalize to the exhibit actually landed on.
   *
   * `replaceState`, NOT `location.hash =`, for two reasons: assigning the hash fires `hashchange`, which
   * remounts this component through the shell's `{#key}` and would wipe the very notice being raised; and
   * replaceState leaves no history entry, so Back returns where the reader came from instead of bouncing
   * off the dead target. The shell's slug rung (`degradeToGallery`) uses the same policy.
   */
  function normalizeAddressToExhibit() {
    const want = address({ view: "exhibit", slug });
    if (location.hash !== want) history.replaceState(null, "", want);
  }

  /** V4 — announce a missed cite target and drop its dead id from the address. */
  function announceMiss() {
    chromeVisible = true;
    normalizeAddressToExhibit();
    setTimeout(() => (chromeVisible = false), 8000);
  }

  /**
   * THE ADDRESS TRACKS THE DEEPEST OPEN RUNG (V101/V24/V84/V52, Archie-99b1).
   *
   * `route.ts` has always PARSED `/o/`, `/a/`, `/s/`, `?xywh` and `?t`, and the viewer has always
   * honoured all five on arrival — it just never WROTE any of them. Every rung of the cite ladder was
   * readable and unreachable: you could follow a link to a note but never produce one from the note
   * you were reading. Three findings collapse into this one seam:
   *   V84 — the narrative spine had no address, so stepping out to the index and back lost your place.
   *   V52 — ADR-0021's `t=` landing seek is correctly built and was structurally UNREACHABLE, because
   *         no address ever carried `t=`. Working code with no way in.
   *   V106 — the finder can only show a result's address once every result HAS one.
   *
   * `replaceState`, never `pushState`. Escape and browser Back both already mean "up a level"; a
   * history entry per selection would redefine Back as "the previous note", which is a different and
   * worse contract. Opening an item from the grid or the story is one level down, so that one does add an
   * entry (`openItem`), and stepping from item to item stays in it.
   *
   * Built through `routeToHash` — the inverse already exists, and hand-building strings here is how
   * the writer and the parser drift into disagreeing. That is not hypothetical: an address nothing
   * can parse is exactly how V100 survived.
   */
  const locus = $derived.by(() => {
    if (!data || !layout) return null;
    // Precedence is the ladder's own: a note is deeper than a section or an object. In a narrative the
    // SECTION is the unit of navigation (the spine may revisit one object across several sections), so
    // an object id would be the wrong grain there; grid/single navigate by object.
    const noteId = locusNote ? (logicalIdOf(locusNote) ?? undefined) : undefined;
    // In a narrative, an object opened FROM the index (ADR-0016's escape-out) is its own reading
    // surface and is DEEPER than the section behind it — so it takes the rung. Otherwise the spine's
    // active section is the narrative's rung, and grid/single use their selected object.
    const openObject = layout.type === "narrative" ? indexObjectId : selectedObjectId;
    const route: ViewerRoute = {
      view: "exhibit",
      slug,
      ...(noteId ? { noteId } : {}),
      ...(!noteId && openObject ? { objectId: openObject } : {}),
      ...(!noteId && !openObject && layout.type === "narrative" && locusSection ? { sectionId: locusSection } : {}),
      // xywh/t ride a note only — that is the grammar route.ts reads, and routeToHash enforces it.
      ...(noteId && locusRegion ? { xywh: locusRegion } : {}),
      ...(noteId && locusTime ? { t: locusTime } : {}),
    };
    return address(route);
  });

  $effect(() => {
    // Don't fight the honest-degrade writers: while the arrival chrome is explaining that a cited
    // target was missing, `normalizeAddressToExhibit` owns the bar. Re-asserting a locus here would
    // race it and could restore the dead address the reader was just rescued from (V4).
    if (locus === null || linkMissing || objectMissing) return;
    if (location.hash !== locus) history.replaceState(history.state, "", locus);
  });

  // The cite panel (V102/V106, Archie-3ea1). Opens over whatever rung is current; the panel itself is
  // a DIALOG, so it never joins the floating chrome Archie-40fe cleared off the canvas.
  let citeOpen = $state(false);

  /** What the reader is looking at, in words — the Cite button's label, the panel's heading and its
   *  citation title. One derivation, so the button cannot name a different thing than the panel cites. */
  const citeSubject = $derived.by(() => {
    const note = locusNote ? noteById(locusNote, data) : undefined;
    if (note) return { kind: "note", title: noteTitleOf(note), type: "graphic" as const, rights: undefined };
    const objId = layout?.type === "narrative" ? indexObjectId : selectedObjectId;
    const obj = objId ? data?.objects.find((o) => o.id === objId) : undefined;
    if (obj) return { kind: obj.mediaType === "sound" || obj.mediaType === "video" ? "recording" : "image", title: obj.label, type: "graphic" as const, rights: objectRightsOf(obj.id) };
    const sec = layout?.type === "narrative" && locusSection
      ? layout.sections?.find((x) => x.id === locusSection)
      : undefined;
    if (sec) return { kind: "section", title: sec.title, type: "chapter" as const, rights: undefined };
    return { kind: "exhibit", title: data?.title ?? slug, type: "webpage" as const, rights: exhibitRights };
  })

  /** A note's first line of body text, trimmed — enough to name it without pasting the whole note. */
  function noteTitleOf(a: W3CAnnotation): string {
    const b = Array.isArray(a.body) ? a.body[0] : a.body;
    const v = (b as { value?: string } | undefined)?.value ?? "";
    const line = v.split(/\n/)[0]?.replace(/[#*_`>]/g, "").trim() ?? "";
    return line.length > 80 ? `${line.slice(0, 77)}…` : line || "Note";
  }

  /** IIIF Content State (ADR-0022) for the current NOTE, or null. Uses the existing codec — there is
   *  exactly one, and writing a second is how two encodings of the same thing start disagreeing.
   *  Null at object/section/exhibit grain: Content State names an annotation on a canvas, so those
   *  rungs genuinely have none, and a fabricated payload that decodes to nothing is worse. */
  const citeContentState = $derived.by(() => {
    if (!locusNote || !data) return null;
    const note = noteById(locusNote, data);
    if (!note) return null;
    // Owner resolution through the canonical walk (the note's id is a published IRI; `locate`
    // normalises both sides via logicalIdOf — the same resolution the A0 seam uses, so the content
    // state can never name a different owner than the note's arrival did).
    const owner = locate(locusNote, data, data.objects);
    if (!owner) return null;
    const sel = selectorOf(note);
    return encodeContentState(note.id, canvasIdOf(owner.objectId), sel ?? { type: "FragmentSelector" });
  });

  const citeData = $derived.by(() => {
    const s = citeSubject;
    // The link is READ from the live address, never re-derived: two derivations of "where am I"
    // drift, and then one of them is wrong. `locus` is what was just written there.
    const url = location.href;
    const { text } = citationFor({
      title: s.title,
      ...(s.type !== "webpage" && data?.title ? { containerTitle: data.title } : {}),
      url,
      ...(s.rights ? { rights: s.rights } : {}),
      type: s.type,
    });
    return { label: s.title, link: url, citation: text, contentState: citeContentState };
  });

  // The selection seam (A0): resolve a note id to its owner+reading and apply the land-in-context state
  // (active reading · selected object · arrived note). Called from onMount for a deep link AND exposed for
  // imperative use — the search overlay (Q-4) and keyboard index (Q-5) jump to a note by calling this, so
  // every "go to this note" path lands identically. No-ops before load (no data).
  // Returns whether the note was found: only onMount then says "You followed a link", because a reader
  // who chose the note in the finder did not. A missing note is announced here, for every caller.
  // `region` belongs to the link that carried it, so every other jump clears it: a region left from an
  // earlier link would frame, and be cited as part of, a note it does not describe.
  function arriveAtNote(targetNote: string, region: string | null = null): boolean {
    if (!data || !layout) return false;
    arrivedRegion = region;
    arrivedSection = null;
    const arrival = locate(targetNote, data, layout.objects);
    if (arrival) {
      if (arrival.reading) reading.activeReading = arrival.reading; // a jump into a reading opens that reading
      // A narrative ignores selectedObjectId (it navigates via its own internal section index, driven by
      // `initialSelected` below) — setting it here for a note that lives on an AV object would hijack the
      // top-level `isAV && activeData` branch (MF-2: same dead-end trap as the objects[0] seeding above).
      if (layout.type !== "narrative") selectedObjectId = arrival.objectId; // land on the object (not the grid overview)
      // The note's PUBLISHED id, never `targetNote` — that is the bare ULID from the address bar, and
      // everything downstream (initialSelected → the annotations identity check → fitBounds) compares
      // against `annotation.id`. Passing the URL segment on was the second half of V100.
      arrivedNote = arrival.noteId; // → Reader/NarrativeReader initialSelected → fitBounds
      linkMissing = false;
      chromeVisible = false; // a notice still up is about an earlier arrival
    } else {
      // The cited note is gone — notes are append-only/tombstoned (ADR-0003), so old citation links
      // outlive their targets. Don't strand a link-follower silently (#8): still raise the arrival
      // chrome, honestly, and land them on the exhibit instead of somewhere generic with no word.
      linkMissing = true;
      announceMiss();
    }
    return !!arrival;
  }

  // Finder accelerators (Q-4): Cmd/Ctrl-K and `/` open the finder from anywhere in the exhibit. `/` is
  // suppressed while typing (input/textarea/select or any contenteditable) so it can't hijack search
  // boxes or note prose. No URL state — the finder is transient (open → find → jump → close).
  function onWindowKey(e: KeyboardEvent) {
    if (hasNotes && (e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      openFinder();
      return;
    }
    if (hasNotes && e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !finderOpen) {
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
      e.preventDefault();
      openFinder();
    }
    // ←/→ object-stepping (Phase 4): move between sibling objects in grid/single readers. NET-NEW — the
    // readers' own onkey is Escape/local only. Narrative arrows stay UNBOUND — the authored scroll leads.
    // Step ONLY when nothing focused owns the arrow: OSD (canvas tabIndex=0) pans + preventDefaults every
    // arrow it handles, so `defaultPrevented` cedes to it (Reader.svelte's "OSD owns the arrows" invariant)
    // and future-proofs anything else that claims the key; native <video>/<audio> controls seek but don't
    // reliably preventDefault, so they join the typing gate. Same not-typing / finder-closed guard as `/`.
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.metaKey && !e.ctrlKey && !e.altKey
        && !e.defaultPrevented && !(finderOpen && !SearchOverlayLazy.failed) && layout && layout.type !== "narrative") {
      const t = e.target as HTMLElement | null;
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "VIDEO" || tag === "AUDIO" || t?.isContentEditable) return;
      const target = stepObjectId(walk, selectedObjectId, e.key === "ArrowRight" ? 1 : -1);
      if (target) { e.preventDefault(); selectedObjectId = target; }
    }
  }

  const isGrid = $derived(layout?.type === "grid");
  // The object opened FROM the narrative index (its own Reader), resolved against both the layout
  // descriptor (for the OSD Reader props) and the published data (for mediaType/duration → AV routing).
  const indexObject = $derived(layout?.objects.find((o) => o.id === indexObjectId));
  const indexData = $derived(data?.objects.find((o) => o.id === indexObjectId));
  const indexIsAV = $derived(indexData?.mediaType === "sound" || indexData?.mediaType === "video");
  const activeObject = $derived(layout?.objects.find((o) => o.id === selectedObjectId));
  // The selected object from the PUBLISHED data (carries mediaType/duration); AV objects render in the
  // temporal MediaPlayer instead of the spatial OSD Reader. Works for single AV and AV-in-a-grid.
  const activeData = $derived(data?.objects.find((o) => o.id === selectedObjectId));
  const isAV = $derived(activeData?.mediaType === "sound" || activeData?.mediaType === "video");
  // Canvas IRI from the published manifest (SNAG fix — matches annotation targets for any publish
  // origin); falls back to the demo BASE reconstruction only if the map lacks it.
  const canvasIdOf = (objectId: string): string => data?.canvasIdByObject[objectId] ?? canvasIdFor(slug, objectId);

  // Rights/credit (Q5): the Viewer renders ALREADY-RESOLVED published values and never re-runs the
  // opt-in cascade (that collapsed at publish) — so the exhibit chrome shows the exhibit's own credit and
  // the Reader shows the OBJECT's own credit, with NO display-time inheritance (no silent drift; Q2). Where
  // an object should carry its own provenance (each Voynich folio = Beinecke), that lives on the object.
  // Descriptive metadata (Archie-b50f) rides the SAME already-resolved path as credit/license — it is
  // a RightsFields member, so it needs no second fetch and inherits the no-display-time-cascade rule:
  // the exhibit header shows the exhibit's own entries, the reader's fold the object's own too.
  const pick = (r: RightsFields | undefined): RightsFields => ({ ...(r?.rights ? { rights: r.rights } : {}), ...(r?.requiredStatement ? { requiredStatement: r.requiredStatement } : {}), ...(r?.metadata?.length ? { metadata: r.metadata } : {}) });
  const exhibitRights = $derived(pick(data ?? undefined));
  const objectRightsOf = (objectId: string): RightsFields => pick(data?.objects.find((x) => x.id === objectId));

  // ONE nav shape (S-3): the object currently reading and the setter that navigates between siblings,
  // derived per layout so the $effect consumes a single snapshot instead of branching on `inNarrative`
  // three times in parallel ternaries. In a leading narrative the reader is the index-opened object
  // (image OR AV — both escape back, so both carry the persistent carousel); otherwise it's the selected
  // object — `activeObject` is undefined only at the grid OVERVIEW (selection null), so the carousel shows
  // for a grid OBJECT (siblings to step) and is suppressed on the overview and for single-object exhibits.
  const reader = $derived(
    layout?.type === "narrative"
      ? { obj: indexObject, set: (id: string | null) => (indexObjectId = id) }
      : { obj: activeObject, set: (id: string | null) => (selectedObjectId = id) },
  );
  // Previous and Next: the items of the search, while the open item is one of them.
  const walk = $derived.by(() => {
    const all = layout?.objects ?? [];
    const found = foundItems(all, walkQuery);
    return found.some((o) => o.id === reader.obj?.id) ? found : all;
  });

  /** Nothing of an earlier note, or of a link that missed, belongs to the place the reader goes to now. */
  function forgetArrival() {
    arrivedNote = arrivedRegion = locusNote = null;
    linkMissing = objectMissing = chromeVisible = false;
  }

  /** Before an item opens from the grid or from the story: browser Back comes back here. */
  function leaveForItem(opened?: GridPlace["opened"]) {
    forgetArrival();
    walkQuery = showingGrid ? itemQuery : "";
    if (showingGrid) keepGrid({ query: itemQuery, ...(opened ? { opened } : {}) });
    addItemEntry(showingGrid ? itemQuery : null);
  }
  function openItem(id: string, top?: number) {
    if (!reader.obj) leaveForItem(top === undefined ? undefined : { id, top });
    reader.set(id);
  }

  function closeItem(grid?: GridPlace) {
    cameBack = { opened: grid?.opened, last: reader.obj?.id };
    if (grid) itemQuery = grid.query;
    forgetArrival();
    reader.set(null);
  }
  let goingBack = false; // history.back() takes a moment, and a second Escape in it would leave the exhibit
  /** Out of the open item, by a control on the page. Where that is where Back goes, it is the same step. */
  function leaveItem() {
    if (goingBack) return;
    goingBack = itemFrom() !== undefined;
    if (goingBack) history.back();
    else closeItem();
  }

  /**
   * The address changed between an item and what is above it, so the exhibit stays, with its reading and
   * its search. False for every other change: that is an arrival, for which the shell mounts a new view.
   */
  export function goTo(next: ViewerRoute): boolean {
    if (!data || !layout || layout.type === "single" || next.view !== "exhibit" || next.slug !== slug) return false;
    if (next.noteId) return false;
    if (next.objectId) {
      if (reader.obj || !layout.objects.some((o) => o.id === next.objectId)) return false;
      forgetArrival();
      walkQuery = itemFrom() ?? "";
      reader.set(next.objectId);
      return true;
    }
    if (!reader.obj) return false;
    const grid = gridHere();
    if (layout.type === "narrative") {
      const section = resolveSectionIndex(next.sectionId, layout.sections ?? []);
      if (next.sectionId && section === null) return false;
      if (section !== null) arrivedSection = section;
      narrativeIndex = !!grid;
    }
    closeItem(grid);
    goingBack = false;
    return true;
  }

  // Filmstrip visibility (Phase 4): a multi-object exhibit shows the strip everywhere EXCEPT a full
  // ObjectGrid surface (the grid overview, or the narrative index) — the grid already IS the survey there,
  // so a strip would double it. A jump reuses the `reader` snapshot: grid → selectedObjectId, narrative →
  // indexObjectId (open the object's own reader), sidestepping the object↔section ambiguity (spike-0005 §1).
  const showingGrid = $derived(
    (layout?.type === "grid" && !selectedObjectId) || (layout?.type === "narrative" && narrativeIndex && !indexObjectId),
  );
  const showFilmstrip = $derived((layout?.objects.length ?? 0) > 1 && !showingGrid);

  // On a slow line the strip's thumbnails would download ahead of the image that a link opens. So they
  // wait until that image opens or fails, for 5 s at most. They do not wait when this exhibit's
  // thumbnails were drawn before (the browser has them), in a story, or for a recording. Once they stop
  // waiting they never wait again in this view, so a strip that has drawn does not go empty.
  // svelte-ignore state_referenced_locally -- `slug` is fixed for a mounted exhibit
  let stripWaits = $state(!stripWidths.has(slug));
  const drawStrip = () => { stripWaits = false; };
  $effect.pre(() => { if (showingGrid || isAV || layout?.type === "narrative") drawStrip(); });
  onMount(() => {
    const limit = setTimeout(drawStrip, 5000);
    return () => clearTimeout(limit);
  });

  // The strip's plate is 84 px, so 240 px is enough. But a reader who came through the grid already has
  // its 480 px set, and a second size would be a second download. A collapsed strip draws nothing, so it
  // decides nothing. `$effect.pre`: the width must be settled before the strip's first <img> exists.
  let stripWidth = $state(240);
  $effect.pre(() => {
    if (showingGrid) stripWidth = stripWidthFor(slug, 480);
    else if (showFilmstrip && !filmstripCollapsed && !stripWaits) stripWidth = stripWidthFor(slug, 240);
  });

  // The one honest arrival line — note/object/section misses each say what wasn't found and where we
  // landed instead (4.4 / 4.6 surface the same honest chrome the note path (#8) established).
  const arrivalMessage = $derived(
    linkMissing
      // V5: was "That note isn’t here anymore", which asserts a DELETION the system cannot know. A miss is
      // equally consistent with a typo, a link to a different library, or a note that never existed. The
      // object and section rungs below already word the same failure class accurately; match them.
      ? "That note isn’t in this exhibit — showing the exhibit instead"
      : objectMissing
        ? "That item isn’t in this exhibit — showing the exhibit instead"
        : sectionMissing
          ? "That section isn’t in this exhibit — showing the exhibit instead"
          : "You followed a link to this note",
  );

  // The Exhibit breadcrumb's "natural start" for a multi-object exhibit = the overview;
  // lifted to the top bar so the un-routed object selection resets on a crumb click (ViewerShell wiring).
  // Narrative's overview is the leading read (close any index-opened object); grid's is the object grid.
  function toOverview() {
    if (layout?.type !== "narrative" || itemFrom() === null) return leaveItem();
    keepGrid(); // this entry is the story now
    narrativeIndex = false;
    closeItem();
  }

  // Lift the object-nav snapshot to ViewerShell's top bar (dba2). Reads the derived `reader` so it
  // re-fires on every navigation, keeping the bar's i/n counter live. An object opened from the
  // narrative INDEX (image or AV) carries the same persistent nav — the index escape and the carousel
  // are consistent. Emits null when there's no reader or only one sibling; clears on teardown so
  // leaving the exhibit doesn't leave a stale carousel in the bar.
  $effect(() => {
    const objs = layout?.objects ?? [];
    const navObject = reader.obj;
    const showCarousel = !!navObject && objs.length > 1;
    onnav?.(
      showCarousel
        ? {
            unit: walk.length < objs.length ? "result" : "item",
            siblings: walk.map((o) => ({ id: o.id, label: o.label })),
            currentId: navObject!.id,
            navigate: reader.set,
            toOverview,
          }
        : null,
    );
    return () => onnav?.(null);
  });
</script>

<svelte:window onkeydown={onWindowKey} />

{#snippet cannotRead()}
  <div class="state error" role="alert"><span class="warn" aria-hidden="true">⚠</span><span>Couldn’t load the viewer. Reload to try again.</span></div>
{/snippet}

<!-- THE EXHIBIT FRAME (ADR-0019 layout row). A flex column: status strip · the reading surface ·
     the docked chrome bar. The reading surface is the only flexible row, so every bar takes its space
     OUT of the canvas rather than sitting on it. -->
<div class="exhibit">
{#if status === "loading"}
  <div class="state"><span class="dot"></span><span>Loading the exhibit…</span></div>
{:else if data && layout}
  {#if data.incomplete}
    <!-- Issue 23 (READPOLICY): an authored layer (a base/per-reading note sidecar, or readings.json) FAILED
         to load — a transient 5xx / torn file, NOT a genuine absence. A quiet, non-blocking status strip so
         the exhibit is never presented as complete when part of it silently dropped. `incomplete` is set by
         readExhibitTree's per-layer degrade across all three read surfaces. -->
    <div class="partial-note" role="status">
      <span class="warn" aria-hidden="true">⚠</span>
      <span>Some notes couldn’t load — showing what’s available.</span>
    </div>
  {/if}
  {#if SearchOverlayLazy.failed || CitePanelLazy.failed || ReadingWallTextLazy.failed}
    <!-- A panel over the exhibit is missing, not the exhibit: say so and leave the reading alone. -->
    <div class="partial-note" role="alert">
      <span class="warn" aria-hidden="true">⚠</span>
      <span>Couldn’t load this part of the viewer. Reload to try again.</span>
    </div>
  {/if}
  {#if isAV && activeData && layout.type !== "narrative"}
    <!-- Key on the object so the player REMOUNTS when stepping between AV siblings (R4) — MediaPlayer's
         media/error state is plain $state with no per-object reset, so without this a failed recording's
         error (or a stale playhead) would persist onto a healthy sibling. Mirrors the Reader's canvas key.
         `layout.type !== "narrative"` guard (MF-2): this branch has no onback/siblings wired (a narrative's
         AV is either the spine's own embedded player or the index-AV player, both of which DO carry an
         escape) — without the guard, selectedObjectId resolving to an AV object (objects[0], or a note
         deep-link) would hijack the whole exhibit into this bare player with no way back. -->
    {#key activeData.id}
      {#if MediaPlayerLazy.current}
        <MediaPlayerLazy.current
          onlocus={(l) => { locusNote = l.noteId; locusTime = l.t; locusRegion = null; }}
          object={activeData}
          annotations={reading.annotationsOf(activeData.id)}
          rights={objectRightsOf(activeData.id)}
          {exhibitRights}
          initialSeek={t}
          onoverview={isGrid ? leaveItem : undefined}
          onopenfinder={(tag) => openFinder(tag)}
          readings={data.readings}
          activeReading={reading.activeReading}
          onreading={reading.openReading}
          readingCount={reading.readingCountOf(activeData.id)}
        />
      {:else if MediaPlayerLazy.failed}{@render cannotRead()}
      {/if}
    {/key}
  {:else if layout.type === "narrative" && layout.sections && layout.objects[0]}
    <!-- The narrative LEADS (ADR-0016 keystone); the object grid stays reachable BEHIND it as an INDEX
         (§137 precision-in/escape-out, §223 anti-trap) — never the old whole-exhibit takeover. Three
         states: read the spine · the index grid · an object opened from the index (its own Reader). -->
    {#if indexObject}
      {#if indexIsAV && indexData}
        <!-- Keyed like the grid-AV player: stepping the carousel between AV index objects must remount. -->
        {#key indexData.id}
          {#if MediaPlayerLazy.current}
            <MediaPlayerLazy.current object={indexData} annotations={reading.annotationsOf(indexData.id)} rights={objectRightsOf(indexData.id)} {exhibitRights} initialSeek={t} onback={leaveItem} onlocus={(l) => { locusNote = l.noteId; locusTime = l.t; locusRegion = null; }} onopenfinder={(tag) => openFinder(tag)} readings={data.readings} activeReading={reading.activeReading} onreading={reading.openReading} readingCount={reading.readingCountOf(indexData.id)} />
          {:else if MediaPlayerLazy.failed}{@render cannotRead()}
          {/if}
        {/key}
      {:else}
        {#if ReaderLazy.current}
          <ReaderLazy.current
            {slug}
            object={{ source: indexObject.source, canvasId: canvasIdOf(indexObject.id), label: indexObject.label, summary: indexData?.summary, ...(indexObject.tileSource ? { tileSource: indexObject.tileSource } : {}) }}
            annotations={reading.annotationsOf(indexObject.id)}
            readings={data.readings}
            activeReading={reading.activeReading}
            onreading={reading.openReading}
            onreadinginfo={reading.reopenWallText}
            readingCount={reading.readingCountOf(indexObject.id)}
            styleOf={reading.readingStyleOf(indexObject.id)}
            frame={reading.frameFor(indexObject.id, indexData?.width, indexData?.height)}
            onback={leaveItem}
            rights={objectRightsOf(indexObject.id)}
            {exhibitRights}
            initialSelected={arrivedNote}
            initialRegion={arrivedRegion}
            onlocus={(l) => { locusNote = l.noteId; locusRegion = l.xywh; }}
            onnotehover={(id) => (reading.hoverNote = id)}
            notesHidden={reading.notesHidden}
            onhiddenchange={(v) => (reading.notesHidden = v)}
            onopenfinder={(tag) => openFinder(tag)}
          />
        {:else if ReaderLazy.failed}{@render cannotRead()}
        {/if}
      {/if}
    {:else if narrativeIndex}
      <!-- Escape-out (§137): the index is a side-trip; one quiet step returns to the leading read. -->
      <div class="index-bar">
        <button class="to-read" onclick={() => { keepGrid(); narrativeIndex = false; }}>
          <span class="back-mark" aria-hidden="true">‹</span>Back to the reading
        </button>
      </div>
      <ObjectGrid
        title={data.title}
        summary={data.summary}
        objects={layout.objects}
        countOf={(id) => reading.annotationsOf(id).length}
        onselect={openItem}
        rights={exhibitRights}
        bind:query={() => itemQuery, search}
        {...cameBack}
      />
    {:else}
      {#if NarrativeReaderLazy.current}
        <NarrativeReaderLazy.current
          slug={slug}
          objects={data.objects}
          canvasIdOf={canvasIdOf}
          annotationsByObject={data.annotationsByObject}
          readingAnnotationsByObject={data.readingAnnotationsByObject}
          annotationsOf={reading.annotationsOf}
          readingCountOf={reading.readingCountOf}
          sections={layout.sections}
          title={data.title}
          rights={exhibitRights}
          readings={data.readings}
          activeReading={reading.activeReading}
          onreading={reading.openReading}
          onreadinginfo={reading.reopenWallText}
          styleFor={reading.readingStyleOf}
          frameFor={(objectId) => { const o = data?.objects.find((x) => x.id === objectId); return reading.frameFor(objectId, o?.width, o?.height); }}
          initialSelected={arrivedNote}
          initialRegion={arrivedRegion}
          initialSection={arrivedSection}
          onlocus={(l) => { locusSection = l.sectionId; arrivedSection = resolveSectionIndex(l.sectionId, layout?.sections ?? []); locusNote = l.noteId; locusRegion = l.xywh; }}
          notesHidden={reading.notesHidden}
          onhiddenchange={(v) => (reading.notesHidden = v)}
          onindex={() => { forgetArrival(); cameBack = {}; narrativeIndex = true; }}
          onopenfinder={(tag) => openFinder(tag)}
        />
      {:else if NarrativeReaderLazy.failed}{@render cannotRead()}
      {/if}
    {/if}
  {:else if activeObject}
    {#if ReaderLazy.current}
      <ReaderLazy.current
        {slug}
        onsettled={stripWaits ? drawStrip : undefined}
        object={{ source: activeObject.source, canvasId: canvasIdOf(activeObject.id), label: activeObject.label, summary: activeData?.summary, ...(activeObject.tileSource ? { tileSource: activeObject.tileSource } : {}) }}
        annotations={reading.annotationsOf(activeObject.id)}
        readings={data.readings}
        activeReading={reading.activeReading}
        onreading={reading.openReading}
        onreadinginfo={reading.reopenWallText}
        readingCount={reading.readingCountOf(activeObject.id)}
        styleOf={reading.readingStyleOf(activeObject.id)}
        frame={reading.frameFor(activeObject.id, activeData?.width, activeData?.height)}
        onback={isGrid ? leaveItem : undefined}
        rights={objectRightsOf(activeObject.id)}
        {exhibitRights}
        initialSelected={arrivedNote}
        initialRegion={arrivedRegion}
        onlocus={(l) => { locusNote = l.noteId; locusRegion = l.xywh; }}
        onnotehover={(id) => (reading.hoverNote = id)}
        notesHidden={reading.notesHidden}
        onhiddenchange={(v) => (reading.notesHidden = v)}
        onopenfinder={(tag) => openFinder(tag)}
        onoverview={isGrid ? leaveItem : undefined}
      />
    {:else if ReaderLazy.failed}{@render cannotRead()}
    {/if}
  {:else}
    <ObjectGrid
      title={data.title}
      summary={data.summary}
      objects={layout.objects}
      countOf={(id) => reading.annotationsOf(id).length}
      onselect={openItem}
      rights={exhibitRights}
      bind:query={() => itemQuery, search}
      {...cameBack}
    />
  {/if}

  <!-- THE DOCKED CHROME BAR. Cite · the item strip · Find — one flow row BELOW the reading surface.
       Everything in it used to be `position: fixed` over the canvas's bottom edge, and the whole of
       Archie-40fe (`--strip-h`, the pill-vs-filmstrip geometry tests, the note card's bottom offset)
       existed to keep those three surfaces off each other and off the image. Siblings in a row cannot
       overlap, so the reservation has nothing left to do.

       Prior art: clover-iiif docks its item strip below the canvas as flow siblings; tropy is the
       counter-example. See ADR-0019, layout row. -->
  <div class="chrome-dock">
    <button class="cite-trigger" onclick={() => (citeOpen = true)}>
      <span class="mark" aria-hidden="true">❝</span><span class="lbl">Cite {citeSubject.kind}</span>
    </button>

    <!-- Filmstrip (Phase 4): the shared survey-and-jump strip. One instance for BOTH readers — clicking a
         thumb routes through `reader.set`, so a grid click lands on selectedObjectId and a narrative click
         opens the object's own Reader (indexObjectId). Hidden on a full-grid surface (it would double it). -->
    {#if showFilmstrip && layout}
      <Filmstrip
        objects={layout.objects}
        currentId={reader.obj?.id ?? layout.sections?.find((s) => s.id === locusSection)?.objectId ?? null}
        collapsed={filmstripCollapsed}
        thumbWidth={stripWidth}
        waiting={stripWaits}
        onjump={(id) => openItem(id)}
        ontoggle={() => (filmstripCollapsed = !filmstripCollapsed)}
      />
    {/if}

    <!-- Finder affordance (Q-4): a quiet visible search trigger in the exhibit chrome — the discoverable
         home for the Cmd/Ctrl-K + `/` accelerators, present in BOTH grid and narrative layouts. -->
    {#if hasNotes}
      <button class="finder-trigger" onclick={() => openFinder()} aria-label="Find a note (⌘K)">
        <span class="glass" aria-hidden="true">⌕</span><span class="lbl">Find a note</span>
        <span class="kbd" aria-hidden="true">⌘K</span>
      </button>
    {/if}
  </div>

  <!-- The reading's wall text — its full voice at the threshold (single-scrim: opens only from the
       legend's chrome, never from inside another scrimmed surface). Dismissal IS entry. -->
  {#if reading.wallReading && ReadingWallTextLazy.current}
    <ReadingWallTextLazy.current reading={reading.wallReading} noteCount={reading.wallStats.notes} sourceCount={reading.wallStats.sources} onclose={reading.dismissWallText} />
  {/if}
  {#if citeOpen && CitePanelLazy.current}
    <CitePanelLazy.current
      label={citeData.label}
      link={citeData.link}
      citation={citeData.citation}
      contentState={citeData.contentState}
      onclose={() => (citeOpen = false)}
    />
  {/if}

  <!-- The ONE mode-independent finder (Q-3/Q-4): a PURE finder over the flattened note tree. On select
       it routes through arriveAtNote (A0 seam) — flips reading + object + fits camera — and closes. -->
  {#if finderOpen}
    {#if SearchOverlayLazy.current}
      <SearchOverlayLazy.current
        data={{ annotationsByObject: data.annotationsByObject, readingAnnotationsByObject: data.readingAnnotationsByObject }}
        objects={layout.objects}
        sections={layout.type === "narrative" ? (layout.sections ?? null) : null}
        initialTag={finderTag}
        onselect={(id) => { if (isGrid && !reader.obj) leaveForItem(); arriveAtNote(id); }}
        onclose={() => (finderOpen = false)}
      />
    {/if}
  {/if}

  <!-- Cold-arrival chrome (§124): orient a link-follower, then fade. Transparent, no gate. -->
  {#if chromeVisible}
    <button class="arrival" transition:fade={{ duration: 400 }} onclick={() => (chromeVisible = false)}>
      <span class="seal" aria-hidden="true">{linkMissing || objectMissing || sectionMissing ? "⚐" : "↪"}</span>
      <span class="msg">{arrivalMessage}</span>
      <span class="dismiss">Dismiss</span>
    </button>
  {/if}
{/if}
</div>

<style>
  /* The exhibit frame (see the template's head comment). Everything in flow stretches except the bars,
     which take exactly their own height; `min-height: 0` is what stops the reading surface refusing to
     shrink below its content and pushing the dock off the bottom of the viewport. */
  .exhibit { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .exhibit > :global(*) { flex: 1 1 auto; min-height: 0; }
  .exhibit > .chrome-dock, .exhibit > .partial-note, .exhibit > .index-bar { flex: none; }

  /* THE DOCKED CHROME BAR — cite (left) · item strip (centre, flexible) · find (right). */
  .chrome-dock {
    display: flex; align-items: flex-end; gap: var(--space-4);
    padding: var(--space-2) var(--space-5);
    background: var(--surface-canvas); border-top: 1px solid var(--border-canvas);
  }
  .chrome-dock > :global(.filmstrip) { flex: 1 1 auto; min-width: 0; }

  /* Load / error states — quiet found-meta chrome over the warm atmospheric ground (Soft Static).
     Spline Sans Mono eyebrow: tracked, uppercase, reduced opacity — it feels found, not announced. */
  .state {
    display: flex; align-items: center; justify-content: center; gap: var(--space-3); height: 100%;
    background: transparent; color: var(--ink-canvas-secondary);
    font-family: var(--font-ui), monospace; font-size: 0.8125rem; letter-spacing: 0.16em;
    text-transform: uppercase; opacity: 0.62;
  }
  .state.error { color: var(--semantic-error); opacity: 0.85; }
  .warn { font-size: 1.1rem; }

  /* Partial-load indicator (Issue 23) — a quiet found-meta strip. DOCKED (2026-07-26): it was pinned
     top-right over the canvas, positioned by trial against the arrival toast and the breadcrumb. It is
     PERSISTENT — it stands for as long as the exhibit is incomplete — so under the layout row it takes
     a row of its own rather than a corner of the image. Non-interactive (pointer-events: none): it
     informs, it never gates. */
  .partial-note {
    display: flex; align-items: center; gap: var(--space-2);
    padding: var(--space-2) var(--space-5);
    background: var(--surface-canvas-raised); color: var(--semantic-error);
    border-bottom: 1px solid color-mix(in srgb, var(--semantic-error) 32%, transparent);
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm); letter-spacing: 0.02em;
    opacity: 0.92; pointer-events: none;
  }
  .partial-note .warn { font-size: 1rem; }
  /* Soft signal dot — the one rationed emerald mark, gently breathing (no hard pixel steps). */
  .dot { width: 8px; height: 8px; border-radius: var(--radius-sm); background: var(--accent); animation: pulse 1.6s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: 0.3; } 50% { opacity: 1; } }

  /* Escape-out from the narrative index (§137 precision-in/escape-out, §223 anti-trap) — a quiet step
     back to the leading read. Mirrors the breadcrumb up-nav idiom: transparent chrome,
     canvas inks, amber (--accent-2) hover (the secondary up/nav signal,
     and the green-on-dark contrast rescue) — the rationed emerald stays free for the one focal action. */
  /* A row of its own above the grid (ADR-0019): over the grid it would cover the toolbar, which stays in
     reach while the grid scrolls. */
  .index-bar { padding: var(--space-2) var(--space-5) 0; background: var(--surface-canvas); }
  .to-read {
    display: inline-flex; align-items: center; gap: var(--space-1);
    background: none; border: none; cursor: pointer; padding: var(--space-2) var(--space-1);
    color: var(--ink-canvas-secondary);
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm); letter-spacing: 0.04em;
    transition: color 160ms ease;
  }
  .to-read:hover { color: var(--accent-2); }
  .to-read .back-mark { font-size: 1.05rem; line-height: 1; }

  /* Cold-arrival chrome — a soft warm-paper toast; understated, fades, not a gate. */
  .arrival {
    position: fixed; z-index: 30; top: var(--space-3); left: 50%; transform: translateX(-50%);
    display: flex; align-items: center; gap: var(--space-3); cursor: pointer;
    padding: var(--space-3) var(--space-4);
    background: var(--surface-canvas-raised); color: var(--ink-canvas-primary);
    border: none;
    border-left: 3px solid var(--accent-2);
    border-radius: var(--radius-md);
    font-family: var(--font-body), sans-serif; font-size: 0.8125rem;
    letter-spacing: 0; text-transform: none;
  }
  /* Finder trigger — a quiet warm-paper pill, the discoverable home for the ⌘K / `/` accelerators.
     Recedes (canvas inks, amber hover) so the read stays the star. */
  .cite-trigger, .finder-trigger {
    flex: none; align-self: center;
    display: inline-flex; align-items: center; gap: var(--space-2);
    padding: var(--space-2) var(--space-4);
    background: var(--surface-canvas-raised); color: var(--ink-canvas-secondary);
    border: none; border-radius: var(--radius-md);
    cursor: pointer;
    font-family: var(--font-ui), sans-serif; font-size: var(--text-ui-sm); letter-spacing: 0.04em;
    transition: color 160ms ease;
  }
  /* As wide as its longest label ("Cite recording"): the label changes while a recording plays through its
     notes, and the item strip beside it must not move each time. */
  .cite-trigger { min-width: 12.5em; justify-content: center; }
  .cite-trigger:hover, .finder-trigger:hover { color: var(--accent-2); }
  .cite-trigger .mark, .finder-trigger .glass { font-size: 1rem; line-height: 1; }
  .finder-trigger .kbd { font-family: var(--font-mono), monospace; font-size: 0.65rem; letter-spacing: 0.1em; color: var(--ink-canvas-muted); }

  /* On a phone the label takes two lines and the keyboard hint goes, so the item strip keeps its room. */
  @media (max-width: 600px) {
    .cite-trigger { min-width: 8.5em; padding-inline: var(--space-2); text-align: left; }
    .cite-trigger .lbl { width: min-content; }
    .finder-trigger .kbd { display: none; }
  }

  .arrival .seal { color: var(--accent-2); font-size: 1rem; }
  .arrival .dismiss {
    font-family: var(--font-ui), monospace; font-size: 0.65rem; font-weight: 500;
    letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink-canvas-muted);
  }
  .arrival:hover .dismiss { color: var(--accent-2); }
</style>
