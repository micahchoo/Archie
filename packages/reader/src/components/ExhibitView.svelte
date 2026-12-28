<script lang="ts">
  import { useReader } from "../reader.svelte.js";
  const thisReader = useReader();
  const { host, library, address, reload, stripWidths } = thisReader;
  // One exhibit: its pages, and the item that is open. It loads the published form, keeps the address, and says what
  // Cite and Search are about. The bar above it is ViewerShell's, which reads `bar`.
  import { flushSync, onDestroy, onMount } from "svelte";
  import { fade } from "svelte/transition";
  import {
    resolveLayout, selectorOf, asExhibitId,
    logicalIdOf, citationFor, encodeContentState,
    type Exhibit, type LayoutDescriptor, type RightsFields, type ExhibitPage, type W3CAnnotation, type ViewerRoute,
  } from "@render/core";
  import type { PublishedExhibit } from "../published.js";
  import { flattenNotes, locate, noteById } from "../note-tree.js";
  import { createReadingSession } from "../reading-session.svelte.js";
  import { resolveSectionIndex } from "../section-landing.js";
  import ObjectGrid from "./ObjectGrid.svelte";
  import ItemColumn from "./ItemColumn.svelte";
  import type { Steps } from "./CanvasStepper.svelte";
  import type { HiddenPanel } from "./Panel.svelte";
  import { lazyComponent } from "../lib/lazy.svelte.js";
  import { originOf } from "../lib/focus.js";

  // LAZY, not static — see lib/lazy.svelte.ts. These four are the app's whole heavy tail
  // (OpenSeadragon + pixi in Reader, wavesurfer in MediaPlayer, minisearch in SearchOverlay), and
  // every one of them is already behind an `{#if}`. Importing them statically put 302 KB gz of
  // canvas engine on a page that shows a grid of cards. An `{#if}` gates rendering; only a dynamic
  // import() gates the download.
  const ReaderLazy = lazyComponent(() => import("./Reader.svelte"));
  const NotesPageLazy = lazyComponent(() => import("./NotesPage.svelte"));
  const AboutPageLazy = lazyComponent(() => import("./AboutPage.svelte"));
  const NarrativeReaderLazy = lazyComponent(() => import("./NarrativeReader.svelte"));
  const MediaPlayerLazy = lazyComponent(() => import("./MediaPlayer.svelte"));
  const SearchOverlayLazy = lazyComponent(() => import("./SearchOverlay.svelte"));
  const CitePanelLazy = lazyComponent(() => import("./CitePanel.svelte"));
  const ReadingWallTextLazy = lazyComponent(() => import("./ReadingWallText.svelte"));
  import { foundItems, stepObjectId } from "../exhibit-nav.js";
  import { exhibitPlace, type GridPlace } from "../exhibit-place.js";
  import Status from "@render/svelte/Status.svelte";
  import { EXHIBIT_FAILED, OPENING_EXHIBIT } from "../status-copy.js";

  const { addItemEntry, gridHere, itemFrom, keepGrid, keepNotes, notesHere, pageBehind } = exhibitPlace(host);

  let { slug, page: linkedPage, noteId, objectId, sectionId, xywh, t, ondegrade }: {
    slug: string;
    page?: ExhibitPage;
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
    /** Slug-level degrade-upward (Phase 3 / 4.3): a load failure (slug absent from the library) calls this
     *  so the shell falls back to the Gallery / the single exhibit. */
    ondegrade: () => void;
  } = $props();

  let status = $state<"loading" | "ready">("loading");
  let data = $state<PublishedExhibit | null>(null);
  let layout = $state<LayoutDescriptor | null>(null);
  const objects = $derived(layout?.objects ?? []);
  const sections = $derived(layout?.type === "narrative" ? (layout.sections ?? []) : null);
  const single = $derived(layout?.type === "single");
  /** The page an exhibit opens with: its narrative leads (ADR-0016). */
  const front = $derived<ExhibitPage>(sections ? "narrative" : "items");
  /** The exhibit has this page: there is something on it. One item needs no list of items. */
  function has(to: ExhibitPage | undefined): to is ExhibitPage {
    if (to === "items") return objects.length > 1 || !sections;
    if (to === "notes") return hasNotes;
    if (to === "narrative") return !!sections;
    return to === "about" && !!(data?.summary || exhibitRights.rights || exhibitRights.requiredStatement?.value || exhibitRights.metadata?.length);
  }
  /** The page that is shown, or that is behind the open item. */
  let page = $state<ExhibitPage>("items");
  let itemId = $state<string | null>(null);
  /** An item is open over a page, and leads back to it. The only item of an exhibit IS its page of items. */
  const over = $derived(!!itemId && !(single && page === "items"));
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
  const reading = createReadingSession({ slug: thisReader.exhibitKey(slug), data: () => data });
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
  let cameBack = $state<{ opened?: GridPlace["opened"]; last?: string | undefined; top?: number | undefined }>({ opened: gridHere()?.opened, last: gridHere()?.opened?.id, top: gridHere()?.top });
  let grid = $state<ObjectGrid>();
  function search(query: string) {
    itemQuery = query;
    if (gridHere()) keepGrid({ query }); // a visitor who came back to the grid now looks for something else
  }
  let notesPage = $state<{ find(): void; leave(): void }>();
  /** The page with all notes has the search in it. */
  function openFinder(tag: string | null = null) {
    if (notesPage) { notesPage.find(); return; }
    finderTag = tag;
    finderOpen = true;
  }

  onMount(async () => {
    try {
      const d = await library.loadPublishedExhibit(slug);
      const secs = d.sections; // narrative spine round-tripped from the published manifest
      const exhibit: Exhibit = {
        id: asExhibitId(`ex-${slug}`), slug, title: d.title, objects: d.objects,
        ...(secs.length ? { sections: secs } : {}),
        ...(d.summary !== undefined ? { summary: d.summary } : {}),
      };
      const l = resolveLayout(exhibit); // sections ⇒ narrative; >1 object ⇒ grid; one ⇒ single
      data = d;
      layout = l;
      const behind = noteId || objectId ? pageBehind() : linkedPage;
      page = has(behind) ? behind : front;
      if (l.type === "single" && page === "items") itemId = l.objects[0]?.id ?? null;
      // Object-cite arrival (#/<slug>/o/<id>, ADR-0018): land on the whole Object, not the overview/spine.
      if (objectId) {
        if (l.objects.some((o) => o.id === objectId)) {
          itemId = objectId;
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

      // deep-link arrival (§82/§124): the shell parses #/<slug>/a/<id> and passes the note id here. Same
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
   * `replace`, for two reasons: a new place would remount this component through the shell's `{#key}` and
   * wipe the very notice being raised; and `replace` leaves no history entry, so Back returns where the
   * visitor came from instead of bouncing off the dead target. The shell's slug rung (`degradeToGallery`) uses the same policy.
   */
  function normalizeAddressToExhibit() {
    const want = address({ view: "exhibit", slug });
    if (host.read().hash !== want) host.replace({ hash: want, state: null });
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
   * `replace`, never `push`. Escape and browser Back both already mean "up a level"; a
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
    // The deepest open thing has the address: a note, else the item, else the section, else the page.
    const noteId = locusNote ? (logicalIdOf(locusNote) ?? undefined) : undefined;
    const route: ViewerRoute = {
      view: "exhibit",
      slug,
      ...(noteId ? { noteId } : {}),
      ...(!noteId && itemId ? { objectId: itemId } : {}),
      ...(!noteId && !itemId && page === "narrative" && locusSection ? { sectionId: locusSection } : {}),
      ...(!noteId && !itemId && page !== front ? { page } : {}),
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
    const { hash, state } = host.read();
    if (hash !== locus) host.replace({ hash: locus, state });
  });

  // The cite panel (V102/V106, Archie-3ea1). Opens over whatever rung is current; the panel itself is
  // a DIALOG, so it never joins the floating chrome Archie-40fe cleared off the canvas.
  let citeOpen = $state(false);

  /** What the reader is looking at, in words — the Cite button's name, the panel's heading and its
   *  citation title. One derivation, so the button cannot name a different thing than the panel cites. */
  const citeSubject = $derived.by(() => {
    const note = locusNote ? noteById(locusNote, data) : undefined;
    if (note) return { kind: "note", title: noteTitleOf(note), type: "graphic" as const, rights: undefined };
    const obj = item;
    if (obj) return { kind: obj.mediaType === "sound" || obj.mediaType === "video" ? "recording" : "image", title: obj.label, type: "graphic" as const, rights: objectRightsOf(obj.id) };
    const sec = page === "narrative" ? sections?.find((x) => x.id === locusSection) : undefined;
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
    const url = host.link();
    const { text } = citationFor({
      title: s.title,
      ...(s.type !== "webpage" && data?.title ? { containerTitle: data.title } : {}),
      ...(url ? { url } : {}),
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
  const inNarrative = (id: string) => page === "narrative" && !itemId && !!sections?.some((s) => s.objectId === id);
  function arriveAtNote(targetNote: string, region: string | null = null): boolean {
    if (!data || !layout) return false;
    arrivedRegion = region;
    arrivedSection = null;
    const arrival = locate(targetNote, data, layout.objects);
    if (arrival) {
      if (arrival.reading && !reading.chosen.includes(arrival.reading)) reading.activeReading = arrival.reading;
      // In the narrative the note opens beside its section. Everywhere else, and for an item that no section is
      // about, its item opens.
      if (!inNarrative(arrival.objectId)) itemId = arrival.objectId;
      // The note's PUBLISHED id, never `targetNote` — that is the bare ULID from the address bar, and
      // everything downstream (initialSelected → the annotations identity check → fitBounds) compares
      // against `annotation.id`. Passing the URL segment on was the second half of V100.
      if (arrivedNote === arrival.noteId) { arrivedNote = null; flushSync(); } // found again after it was closed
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

  /** Go to a note that the visitor found. Where its item opens, Back returns from it. */
  function findNote(id: string) {
    const owner = data && locate(id, data, objects)?.objectId;
    if (owner && !itemId && !inNarrative(owner)) leaveForItem();
    arriveAtNote(id);
  }

  // Finder accelerators (Q-4): Cmd/Ctrl-K and `/` open the finder from anywhere in the exhibit. `/` is
  // suppressed while typing (input/textarea/select or any contenteditable) so it can't hijack search
  // boxes or note prose. No URL state — the finder is transient (open → find → jump → close).
  function onWindowKey(e: KeyboardEvent) {
    if (e.defaultPrevented) return; // the page around the reader, or a control in it, has used this key
    if (hasNotes && (e.key === "k" || e.key === "K") && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      openFinder();
      return;
    }
    if (hasNotes && e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey && !finderOpen) {
      const t = originOf(e);
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || t?.isContentEditable) return;
      e.preventDefault();
      openFinder();
    }
    // ←/→ object-stepping (Phase 4): move between sibling items while one is open. In the narrative the arrows stay
    // unbound: the authored scroll leads.
    // Step ONLY when nothing focused owns the arrow: OSD (canvas tabIndex=0) pans + preventDefaults every
    // arrow it handles, so `defaultPrevented` cedes to it (Reader.svelte's "OSD owns the arrows" invariant)
    // and future-proofs anything else that claims the key; native <video>/<audio> controls seek but don't
    // reliably preventDefault, so they join the typing gate. Same not-typing / finder-closed guard as `/`.
    if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.metaKey && !e.ctrlKey && !e.altKey
        && !e.defaultPrevented && !(finderOpen && !SearchOverlayLazy.failed) && itemId) {
      const t = originOf(e);
      const tag = t?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "VIDEO" || tag === "AUDIO" || t?.isContentEditable) return;
      if (stepItem(e.key === "ArrowRight" ? 1 : -1)) e.preventDefault();
    }
  }

  // From the published data, which says what kind of media it is.
  const item = $derived(data?.objects.find((o) => o.id === itemId));
  const isAV = $derived(item?.mediaType === "sound" || item?.mediaType === "video");
  // Canvas IRI from the published manifest (SNAG fix — matches annotation targets for any publish
  // origin); falls back to the library's base only if the map lacks it.
  const canvasIdOf = (objectId: string): string => data?.canvasIdByObject[objectId] ?? library.canvasIdFor(slug, objectId);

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

  // Previous and Next: the items of the search, while the open item is one of them.
  const walk = $derived.by(() => {
    const found = foundItems(objects, walkQuery);
    return found.some((o) => o.id === itemId) ? found : objects;
  });
  /** The arrow in the panel that was used last. A recording's panel is a new one for each item, and gives the keyboard
   *  back to it. */
  let held = $state<-1 | 1>();
  function stepItem(delta: -1 | 1): boolean {
    const next = stepObjectId(walk, itemId, delta);
    if (!next) return false;
    arrivedNote = arrivedRegion = null;
    held = undefined;
    itemId = next;
    return true;
  }
  const steps = $derived.by<Steps | null>(() => {
    const index = walk.findIndex((o) => o.id === itemId);
    if (index < 0 || walk.length < 2) return null;
    return {
      unit: walk.length < objects.length ? "result" : "item", index, total: walk.length, held,
      prevLabel: walk[index - 1]?.label, nextLabel: walk[index + 1]?.label,
      onstep: (delta) => { if (stepItem(delta)) held = delta; },
    };
  });

  /** Nothing of an earlier note, or of a link that missed, belongs to the place the reader goes to now. */
  function forgetArrival() {
    arrivedNote = arrivedRegion = locusNote = null;
    linkMissing = objectMissing = chromeVisible = false;
  }

  /** Before an item opens from the grid or from the narrative: browser Back comes back here. */
  function leaveForItem(opened?: GridPlace["opened"]) {
    forgetArrival();
    walkQuery = showingGrid ? itemQuery : "";
    if (showingGrid) keepGrid({ query: itemQuery, ...(opened ? { opened } : {}) });
    addItemEntry(page, showingGrid ? itemQuery : null);
  }
  function openItem(id: string, top?: number) {
    if (!itemId) leaveForItem(top === undefined ? undefined : { id, top });
    held = undefined;
    itemId = id;
  }

  /** To the page behind the item, or to another one. */
  function showPage(next: ExhibitPage, grid?: GridPlace) {
    cameBack = { opened: grid?.opened, last: itemId ?? undefined, top: grid?.top };
    if (grid) itemQuery = grid.query;
    forgetArrival();
    page = next;
    itemId = single && next === "items" ? objects[0]!.id : null;
  }

  const addressOf = (to: ExhibitPage) => address({ view: "exhibit", slug, ...(to === front ? {} : { page: to }) });
  function goToPage(to: ExhibitPage) {
    leaving();
    host.push({ hash: addressOf(to), state: null });
    showPage(to);
  }
  /** Call before another place takes this one's. Back then shows the grid where the visitor left it. */
  export function leaving() {
    if (showingGrid) keepGrid({ query: itemQuery, top: grid?.scrolled() ?? 0 });
    notesPage?.leave();
  }

  // Also while the visitor scrolls, for a reload: a page that goes away can no longer write to its history entry.
  let keeping: ReturnType<typeof setTimeout> | undefined;
  function keepSoon() {
    clearTimeout(keeping);
    keeping = setTimeout(leaving, 200);
  }
  onDestroy(() => clearTimeout(keeping));

  let goingBack = false; // going back takes a moment, and a second Escape in it would leave the exhibit
  /** Out of the open item, by a control on the page. Where that is where Back goes, it is the same step. */
  function leaveItem() {
    if (goingBack) return;
    goingBack = itemFrom() !== undefined;
    if (goingBack) host.back();
    else showPage(page);
  }

  /**
   * The address changed to another page of this exhibit, or between an item and what is behind it. So the exhibit
   * stays, with its reading and its search. False for every other change: that is an arrival, for which the shell
   * mounts a new view.
   */
  export function goTo(next: ViewerRoute): boolean {
    if (!data || next.view !== "exhibit" || next.slug !== slug || next.noteId) return false;
    if (next.objectId && !single) {
      if (itemId || !objects.some((o) => o.id === next.objectId)) return false;
      forgetArrival();
      walkQuery = itemFrom() ?? "";
      held = undefined;
      const behind = pageBehind();
      page = has(behind) ? behind : front;
      itemId = next.objectId;
      return true;
    }
    const section = resolveSectionIndex(next.sectionId, sections ?? []);
    if (next.sectionId && section === null) return false;
    const to = section === null && has(next.page) ? next.page : front;
    // Two quick steps back can both report the place where the second one ends.
    if (!over && to === page) return to === front && !!next.sectionId && next.sectionId === locusSection;
    showPage(to, gridHere());
    // Said here and not only by the narrative when it is there: until then the address would lose its section.
    if (section !== null) { arrivedSection = section; locusSection = sections![section]!.id; }
    goingBack = false;
    return true;
  }

  /** The IIIF identifier of the item that is on the screen. Null while none is. */
  export function openCanvas(): string | null {
    const id = itemId ?? (page === "narrative" ? sections?.find((s) => s.id === locusSection)?.objectId : undefined);
    return (id && data?.canvasIdByObject[id]) || null;
  }

  const showingGrid = $derived(!!layout && !itemId && page === "items");
  const showsPicture = $derived(!!itemId || page === "narrative");
  const showColumn = $derived(!!itemId && objects.length > 1 && thisReader.wide);

  // On a slow line the column's thumbnails would download ahead of the image that a link opens. So they
  // wait until that image opens or fails, for 5 s at most. They do not wait when this exhibit's
  // thumbnails were drawn before (the browser has them), or for a recording. Once they stop
  // waiting they never wait again in this view, so a column that has drawn does not go empty.
  // svelte-ignore state_referenced_locally -- `slug` is fixed for a mounted exhibit
  let stripWaits = $state(!stripWidths.has(slug));
  const drawStrip = () => { stripWaits = false; };
  $effect.pre(() => { if (showingGrid || isAV) drawStrip(); });
  onMount(() => {
    const limit = setTimeout(drawStrip, 5000);
    return () => clearTimeout(limit);
  });

  /** The first surface to draw an exhibit's thumbnails decides; later calls return that answer. It is kept
   *  with the reader, because the shell remounts this view for a link, and the browser's cache outlives that. */
  function stripWidthFor(wanted: number): number {
    const width = stripWidths.get(slug) ?? wanted;
    stripWidths.set(slug, width);
    return width;
  }
  // The column's plate is 88 px, so 240 px is enough. But a visitor who came through the grid already has
  // its 480 px set, and a second size would be a second download. `$effect.pre`: the width must be settled before the
  // column's first <img> exists.
  let stripWidth = $state(240);
  $effect.pre(() => {
    if (showingGrid) stripWidth = stripWidthFor(480);
    else if (showColumn && !stripWaits) stripWidth = stripWidthFor(240);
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

  let hiddenPanel = $state.raw<HiddenPanel | null>(null);
  let zoom = $state(1);

  /** For the bar above the exhibit. Each part is read when the bar draws it. */
  export const bar = {
    get ready() { return !!data; },
    /** Out of the open item. */
    get up() { return over ? leaveItem : undefined; },
    /** The pages with something on them. None when there is no other page to go to. */
    get pages() {
      const all: { label: string; href: string; here: "page" | "true" | undefined; back?: (() => void) | undefined }[] = [];
      for (const [to, label] of [["items", single ? "Item" : "Items"], ["notes", "Notes"], ["narrative", "Narrative"], ["about", "About"]] as const) {
        if (!has(to)) continue;
        all.push({
          label, href: addressOf(to),
          here: page === to && !over ? "page" : over && to === "items" ? "true" : undefined, // an item is one of the Items
          // Where the open item was opened from this page, its link is the step back to the same place on it.
          back: over && page === to && itemFrom() !== undefined ? leaveItem : undefined,
        });
      }
      return all.length > 1 ? all : [];
    },
    /** How far in the picture is, or null at rest. */
    get zoom() { return !showsPicture || isAV || Math.abs(zoom - 1) < 0.05 ? null : zoom; },
    get hiddenPanel() { return showsPicture ? hiddenPanel : null; },
    get search() { return hasNotes && !notesPage ? () => openFinder() : null; },
    get citeKind() { return citeSubject.kind; },
    cite: () => { citeOpen = true; },
  };
</script>

<svelte:window onkeydown={thisReader.keys(onWindowKey)} />

{#snippet waitFor(part: { failed: boolean })}
  {#if part.failed}<Status error text={EXHIBIT_FAILED} action={reload} />{:else}<Status text={OPENING_EXHIBIT} />{/if}
{/snippet}

<!-- What the visitor came for takes all the height but a message's. -->
<div class="exhibit" onscrollcapture={keepSoon}>
{#if status === "loading"}
  <Status text={OPENING_EXHIBIT} />
{:else if data && layout}
  {#if data.incomplete}
    <!-- Issue 23 (READPOLICY): an authored layer (a base/per-reading note sidecar, or readings.json) FAILED
         to load — a transient 5xx / torn file, NOT a genuine absence. A quiet, non-blocking status strip so
         the exhibit is never presented as complete when part of it silently dropped. `incomplete` is set by
         readExhibitTree's per-layer degrade across all three read surfaces. -->
    <Status strip error text="Some notes couldn’t be loaded. The others are here." action={reload} />
  {/if}
  <!-- A panel over the exhibit is missing, not the exhibit: name it and leave the reading alone. -->
  {#each [[SearchOverlayLazy, "The note search"], [CitePanelLazy, "The citation panel"], [ReadingWallTextLazy, "The text about this reading"]] as const as [panel, name] (name)}
    {#if panel.failed}<Status strip error text={`${name} couldn’t be loaded.`} action={reload} />{/if}
  {/each}
  {#if item}
    <div class="item-screen">
      {#if showColumn}
        <ItemColumn {objects} currentId={itemId} thumbWidth={stripWidth} waiting={stripWaits} onjump={openItem} />
      {/if}
      {#if isAV}
        <!-- Its state is that of one recording, so another item gets a new player. -->
        {#key item.id}
          {#if MediaPlayerLazy.current}
            <MediaPlayerLazy.current {slug} object={item} annotations={reading.annotationsOf(item.id)} session={reading} readings={data.readings}
              rights={objectRightsOf(item.id)} {exhibitRights} items={steps} initialSelected={arrivedNote} initialSeek={t}
              onlocus={(l) => { locusNote = l.noteId; locusTime = l.t; locusRegion = null; }}
              onup={over ? leaveItem : undefined} onopenfinder={openFinder} onhidden={(panel) => (hiddenPanel = panel)} />
          {:else}{@render waitFor(MediaPlayerLazy)}
          {/if}
        {/key}
      {:else if ReaderLazy.current}
        <ReaderLazy.current {slug} object={item} canvasId={canvasIdOf(item.id)} annotations={reading.annotationsOf(item.id)} session={reading} readings={data.readings}
          rights={objectRightsOf(item.id)} {exhibitRights} items={steps} initialSelected={arrivedNote} initialRegion={arrivedRegion}
          onlocus={(l) => { locusNote = l.noteId; locusRegion = l.xywh; locusTime = null; }} onsettled={stripWaits ? drawStrip : undefined}
          onup={over ? leaveItem : undefined} onopenfinder={openFinder} onzoom={(r) => (zoom = r)} onhidden={(panel) => (hiddenPanel = panel)} />
      {:else}{@render waitFor(ReaderLazy)}
      {/if}
    </div>
  {:else if page === "narrative" && sections}
    {#if NarrativeReaderLazy.current}
      <NarrativeReaderLazy.current {slug} objects={data.objects} annotationsByObject={data.annotationsByObject} readingAnnotationsByObject={data.readingAnnotationsByObject}
        session={reading} {sections} title={data.title} rights={exhibitRights} readings={data.readings}
        initialSelected={arrivedNote} initialRegion={arrivedRegion} initialSection={arrivedSection}
        onlocus={(l) => { locusSection = l.sectionId; arrivedSection = resolveSectionIndex(l.sectionId, sections ?? []); locusNote = l.noteId; locusRegion = l.xywh; }}
        onup={has("items") ? () => goToPage("items") : undefined} onopenfinder={openFinder} onzoom={(r) => (zoom = r)} onhidden={(panel) => (hiddenPanel = panel)} />
    {:else}{@render waitFor(NarrativeReaderLazy)}
    {/if}
  {:else if page === "notes"}
    {#if NotesPageLazy.current}
      <NotesPageLazy.current bind:this={notesPage} {data} {objects} readings={data.readings} thumbWidth={stripWidthFor(480)} place={notesHere()}
        hrefOf={(id) => address({ view: "exhibit", slug, noteId: id })} onkeep={keepNotes} onopen={findNote} />
    {:else}{@render waitFor(NotesPageLazy)}
    {/if}
  {:else if page === "about"}
    {#if AboutPageLazy.current}
      <AboutPageLazy.current title={data.title} summary={data.summary} rights={exhibitRights} />
    {:else}{@render waitFor(AboutPageLazy)}
    {/if}
  {:else}
    <ObjectGrid
      bind:this={grid}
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
        {sections}
        initialTag={finderTag}
        onselect={findNote}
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
  .exhibit { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .exhibit > :global(*) { flex: 1 1 auto; min-height: 0; }
  .exhibit > :global(.status.strip) { flex: none; }
  .item-screen { display: flex; }
  .item-screen > :global(:is(.reader, .player)) { flex: 1; min-width: 0; height: auto; }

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
  .arrival .seal { color: var(--accent-2); font-size: 1rem; }
  .arrival .dismiss {
    font-family: var(--font-ui), monospace; font-size: 0.65rem; font-weight: 500;
    letter-spacing: 0.16em; text-transform: uppercase; color: var(--ink-canvas-muted);
  }
  .arrival:hover .dismiss { color: var(--accent-2); }
</style>
