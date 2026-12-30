<script lang="ts">
  import { useReader } from "../reader.svelte.js";
  const thisReader = useReader();
  const { host, library, address, thumbWidths } = thisReader;
  // One exhibit: its pages, and the item that is open. It loads the published form, keeps the address, and says what
  // Cite and Search are about. The bar above it is ViewerShell's, which reads `bar`.
  import { flushSync, getContext, onDestroy, onMount, setContext } from "svelte";
  import { CITE_EXHIBIT, CITE_GALLERY, type GalleryRef, type OpenExhibit } from "../cite-context.js";
  import {
    resolveLayout, selectorOf, asExhibitId,
    logicalIdOf, encodeContentState,
    type Exhibit, type LayoutDescriptor, type RightsFields, type ExhibitPage, type W3CAnnotation, type ViewerRoute,
  } from "@render/core";
  import type { PublishedExhibit } from "../published.js";
  import { navTold } from "../product-copy.js";
  import { titleOfNote } from "../cited.js";
  import type { Cited } from "../reference.js";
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
  // (OpenSeadragon + pixi in Reader, wavesurfer in MediaPlayer), and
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
  import { foundItems, stepObjectId } from "../exhibit-nav.js";
  import { exhibitPlace, type GridPlace } from "../exhibit-place.js";
  import Notice from "./Notice.svelte";
  import Status from "@render/svelte/Status.svelte";
  import Failed from "./Failed.svelte";
  import { EXHIBIT_FAILED, ONLY_YOURS, OPENING_EXHIBIT, SEND_THE_FILE } from "../status-copy.js";

  const { addItemEntry, gridHere, itemFrom, keepGrid, keepNotes, keepStory, notesHere, pageBehind, storyHere } = exhibitPlace(host);

  let { slug, page: linkedPage, noteId, objectId, sectionId, xywh, t, compare, reading: linkedReading, ondegrade, visiting = false }: {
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
    /** The two readings that the link compares. */
    compare?: [string, string];
    /** The one that it shows. */
    reading?: string;
    /** Slug-level degrade-upward (Phase 3 / 4.3): a load failure (slug absent from the library) calls this
     *  so the shell falls back to the Gallery / the single exhibit. */
    ondegrade: (slug: string) => boolean;
    /** The visitor came by a link or by Back, and not with the page. */
    visiting?: boolean;
  } = $props();

  let status = $state<"loading" | "ready" | "failed">("loading");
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
    return to === "about" && !!(data?.summary || exhibitRights.rights || exhibitRights.requiredStatement?.value || exhibitRights.metadata?.length || libraryRights);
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
  /** What a link led to and is not here. Said above the exhibit until the visitor puts it away or goes on. "Not in this
   *  exhibit" and not "deleted": a miss is also a typo, or a link to another library (V5). */
  let missing = $state<"note" | "item" | "section" | null>(null);
  // Section landing (4.6): a #/<slug>/s/<id> cite resolves to a spine index here (floored to range).
  // null = no section cite / unresolved.
  let arrivedSection = $state<number | null>(null);
  /** How far down in it a visitor was who comes back. */
  let arrivedLine = $state<number>();
  const lineOf = (section: number) => { const kept = storyHere(); return kept?.section === sections?.[section]?.id ? kept?.line : undefined; };
  // The place that is shown took the place of the one with the control that opened it: the keyboard continues at its name.
  // svelte-ignore state_referenced_locally -- a new arrival mounts a new view
  let arriving = $state(visiting);

  // The reading session (reading-session.svelte.ts) owns all Reading state; the address/locus coupling and
  // the navigation state stay here. `data` is read through a closure so the session's derivations
  // track the exhibit filling in on mount.
  const reading = createReadingSession({ data: () => data, here: () => itemId ?? (page === "narrative" ? sections?.find((s) => s.id === locusSection)?.objectId : null) ?? null });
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

  onMount(load);
  async function load() {
    status = "loading";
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
          // SAY SO, never silently.
          announceMiss("item");
        }
      }

      // Before the note: one of a reading that is already chosen leaves the choice as it is.
      readAs(compare, linkedReading);

      // Section-cite arrival (#/<slug>/s/<id>, ADR-0021 / 4.6): floor an out-of-range target to the
      // nearest valid section; an unknown id is said. Only meaningful for a spine.
      if (sectionId && secs.length) {
        const idx = resolveSectionIndex(sectionId, secs);
        if (idx !== null) { arrivedSection = idx; arrivedLine = lineOf(idx); }
        else announceMiss("section");
      }
      status = "ready";

      // deep-link arrival (§82/§124): the shell parses #/<slug>/a/<id> and passes the note id here. Same
      // path the search overlay (Q-4) and keyboard index activation (Q-5) take — see arriveAtNote.
      // The xywh sub-region (4.2) rides along so the camera fits the cited region, not the note's bounds.
      if (noteId) arriveAtNote(noteId, xywh);
    } catch {
      // Slug-level degrade-upward (4.3): a load failure (most commonly a slug absent from the library →
      // readExhibitTree 404) hands UP to the shell, which falls back to the Gallery / single exhibit,
      // never a dead full-screen error. An exhibit that the library does hold stays here, and says so.
      if (!ondegrade(slug)) status = "failed";
    }
  }

  /** The readings that an address says. One that says none ends a comparison, and leaves the reading. */
  function readAs(compare: [string, string] | undefined, one: string | undefined) {
    const known = (id: string | undefined) => data!.readings.some((r) => r.id === id);
    if (compare?.every(known)) [reading.activeReading, reading.comparedReading] = compare;
    else if (known(one)) reading.activeReading = one!;
    else reading.comparedReading = null;
  }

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
  function announceMiss(what: NonNullable<typeof missing>) {
    missing = what;
    normalizeAddressToExhibit();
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
      ...(reading.activeReading && reading.comparedReading ? { compare: [reading.activeReading, reading.comparedReading] } : {}),
      // A note of the reading opens it by itself.
      ...(reading.isChosen && reading.activeReading && !(locusNote && locate(locusNote, data, data.objects)?.reading === reading.activeReading) ? { reading: reading.activeReading } : {}),
    };
    return address(route);
  });

  $effect(() => {
    if (locus === null) return;
    const { hash, state } = host.read();
    if (hash !== locus) host.replace({ hash: locus, state });
  });

  // The cite panel (V102/V106, Archie-3ea1). Opens over whatever rung is current; the panel itself is
  // a DIALOG, so it never joins the floating chrome Archie-40fe cleared off the canvas.
  let citeOpen = $state(false);

  /** What the reader is looking at, in words — the Cite button's name, the panel's heading and its
   *  citation title. One derivation, so the button cannot name a different thing than the panel cites. */
  const citeSubject = $derived.by((): { kind: string; title: string; cited: Cited } => {
    const note = locusNote ? noteById(locusNote, data) : undefined;
    if (note) {
      const on = data && locate(note.id, data, data.objects)?.objectId;
      return { kind: "note", title: titleOfNote(note), cited: { type: "note", note, item: on ? objectRightsOf(on) : {} } };
    }
    if (item) return { kind: isAV ? "recording" : "image", title: item.label, cited: { type: "item", title: item.label, rights: objectRightsOf(item.id) } };
    const sec = page === "narrative" ? sections?.find((x) => x.id === locusSection) : undefined;
    if (sec) return { kind: "section", title: sec.title, cited: { type: "section", title: sec.title } };
    return { kind: "exhibit", title: data?.title ?? slug, cited: { type: "exhibit" } };
  });

  /** Whether another viewer can fetch what has this id. A site that was exported without its web address has relative ids,
   *  and the ids of a library that Studio keeps are names only: nothing stands at that address. */
  const onTheWeb = (id: string) => /^https?:\/\//.test(id) && !library.isLiveSlug(slug);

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
    const canvas = canvasIdOf(owner.objectId);
    if (!onTheWeb(canvas)) return null;
    const sel = selectorOf(note);
    return encodeContentState(note.id, canvas, sel ?? { type: "FragmentSelector" });
  });

  /** Where the library was published for an address: another viewer can fetch the manifest there. */
  const manifestAt = $derived(onTheWeb(data?.base ?? "") ? `${data!.base}${slug}/manifest.json` : null);

  /** The address of this page shows the exhibit to nobody else. What to do then; null: it does show it. */
  const onlyHere = () => (thisReader.byHand ? SEND_THE_FILE : library.isLiveSlug(slug) ? host.noLink ?? ONLY_YOURS : null);

  const citeData = $derived.by(() => {
    const s = citeSubject;
    // The link is READ from the live address, never re-derived: two derivations of "where am I"
    // drift, and then one of them is wrong. `locus` is what was just written there.
    const alone = onlyHere(), url = alone ? null : host.link();
    return { label: s.title, link: url, noLink: url ? undefined : alone ?? host.noLink, cited: s.cited, exhibit: { title: data?.title ?? slug, rights: exhibitRights, publishedAt: data?.publishedAt }, contentState: citeContentState };
  });

  // The selection seam (A0): resolve a note id to its owner+reading and apply the land-in-context state
  // (active reading · selected object · arrived note). Called from onMount for a deep link AND exposed for
  // imperative use — the search overlay (Q-4) and keyboard index (Q-5) jump to a note by calling this, so
  // every "go to this note" path lands identically. No-ops before load (no data).
  // A missing note is announced here, for every caller. A note that is found says it itself: it is open.
  // `region` belongs to the link that carried it, so every other jump clears it: a region left from an
  // earlier link would frame, and be cited as part of, a note it does not describe.
  const inNarrative = (id: string) => page === "narrative" && !itemId && !!sections?.some((s) => s.objectId === id);
  function arriveAtNote(targetNote: string, region: string | null = null): void {
    if (!data || !layout) return;
    arrivedRegion = region;
    arrivedSection = null;
    const arrival = locate(targetNote, data, layout.objects);
    if (arrival) {
      if (arrival.reading && !(reading.isChosen && reading.chosen.includes(arrival.reading))) reading.activeReading = arrival.reading;
      // In the narrative the note opens beside its section. Everywhere else, and for an item that no section is
      // about, its item opens.
      if (!inNarrative(arrival.objectId)) itemId = arrival.objectId;
      // The note's PUBLISHED id, never `targetNote` — that is the bare ULID from the address bar, and
      // everything downstream (initialSelected → the annotations identity check → fitBounds) compares
      // against `annotation.id`. Passing the URL segment on was the second half of V100.
      if (arrivedNote === arrival.noteId) { arrivedNote = null; flushSync(); } // found again after it was closed
      arrivedNote = arrival.noteId; // → Reader/NarrativeReader initialSelected → fitBounds
      missing = null; // a notice still up is about an earlier arrival
    } else {
      // The cited note is gone — notes are append-only/tombstoned (ADR-0003), so old citation links
      // outlive their targets. Don't strand a link-follower silently (#8).
      announceMiss("note");
    }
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
  setContext(CITE_EXHIBIT, {
    get slug() { return slug; },
    itemOf: (cite) => cite.sectionId ? layout?.sections?.find((s) => s.id === cite.sectionId)?.objectId
      : cite.noteId && data ? locate(cite.noteId, data, data.objects)?.objectId : undefined,
  } satisfies OpenExhibit);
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
  // Said as the library's, never as the exhibit's: its author did not say so.
  const gallery = getContext<GalleryRef | undefined>(CITE_GALLERY);
  const libraryRights = $derived(!exhibitRights.rights && gallery?.value?.library.rights ? pick(gallery.value.library) : undefined);
  const objectRightsOf = (objectId: string): RightsFields => pick(data?.objects.find((x) => x.id === objectId));

  // Previous and Next: the items of the search, while the open item is one of them.
  const walk = $derived.by(() => {
    const found = foundItems(objects, walkQuery);
    return found.some((o) => o.id === itemId) ? found : objects;
  });
  /** The arrow in the panel that was used last. A recording's panel is a new one for each item, and gives the keyboard
   *  back to it. */
  let held = $state<-1 | 1>();
  let told = $state(""); // for a screen reader: what the last step has led to
  function stepItem(delta: -1 | 1): boolean {
    const next = stepObjectId(walk, itemId, delta);
    if (!next) return false;
    arrivedNote = arrivedRegion = null;
    held = undefined;
    itemId = next;
    if (steps) told = navTold(steps.index, steps.total, steps.unit, item!.label);
    return true;
  }
  const steps = $derived.by<Steps | null>(() => {
    const index = walk.findIndex((o) => o.id === itemId);
    if (index < 0 || walk.length < 2) return null;
    return {
      unit: walk.length < objects.length ? "result" : "item", index, total: walk.length, held,
      prevLabel: walk[index - 1]?.label, nextLabel: walk[index + 1]?.label,
      onstep: (delta) => { if (stepItem(delta)) held = delta; },
      hrefOf: (delta) => { const to = walk[index + delta]; return to && itemHref(to.id); },
    };
  });

  /** Nothing of an earlier note, or of a link that missed, belongs to the place the reader goes to now. */
  function forgetArrival() {
    arrivedNote = arrivedRegion = locusNote = null;
    missing = null;
  }

  /** Before an item opens from the grid or from the narrative: browser Back comes back here. */
  function leaveForItem(opened?: GridPlace["opened"]) {
    forgetArrival();
    walkQuery = showingGrid ? itemQuery : "";
    if (showingGrid) keepGrid({ query: itemQuery, ...(opened ? { opened } : {}) });
    else if (story) leaving();
    addItemEntry(page, showingGrid ? itemQuery : null);
    arriving = true;
  }
  function openItem(id: string, top?: number) {
    told = "";
    if (!itemId) leaveForItem(top === undefined ? undefined : { id, top });
    held = undefined;
    itemId = id;
  }

  /** To the page behind the item, or to another one. */
  function showPage(next: ExhibitPage, grid?: GridPlace) {
    cameBack = { opened: grid?.opened, last: itemId ?? undefined, top: grid?.top };
    if (grid) itemQuery = grid.query;
    forgetArrival();
    arriving = true;
    page = next;
    itemId = single && next === "items" ? objects[0]!.id : null;
  }

  const itemHref = (id: string) => address({ view: "exhibit", slug, objectId: id });
  const noteHref = (id: string) => address({ view: "exhibit", slug, noteId: logicalIdOf(id) ?? id });
  const addressOf = (to: ExhibitPage) => address({ view: "exhibit", slug, ...(to === front ? {} : { page: to }) });
  function goToPage(to: ExhibitPage) {
    leaving();
    host.push({ hash: addressOf(to), state: null });
    showPage(to);
  }
  /** Call before another place takes this one's. Back then shows the grid or the story where the visitor left it. */
  export function leaving() {
    if (showingGrid) keepGrid({ query: itemQuery, top: grid?.scrolled() ?? 0 });
    notesPage?.leave();
    if (story) keepStory(story.place());
  }

  // Also while the visitor scrolls, types or chooses, for a reload: a page that goes away can no longer write to its history entry.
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
    citeOpen = finderOpen = false; // they are about the place that the visitor leaves
    if (next.objectId && !single) {
      if (itemId || !objects.some((o) => o.id === next.objectId)) return false;
      forgetArrival();
      walkQuery = itemFrom() ?? "";
      held = undefined;
      arriving = true;
      const behind = pageBehind();
      page = has(behind) ? behind : front;
      itemId = next.objectId;
      return true;
    }
    const section = resolveSectionIndex(next.sectionId, sections ?? []);
    if (next.sectionId && section === null) return false;
    const to = section === null && has(next.page) ? next.page : front;
    if (!over && to === page) {
      // The address decides: a section is shown, and not the note beside it. Two quick steps back can both report the place
      // where the second one ends, and it stays as it is.
      if (section === null || !story) return false;
      forgetArrival();
      readAs(next.compare, next.reading);
      arriving = true;
      story.comeBack(section, lineOf(section));
      return true;
    }
    if (section !== null) { readAs(next.compare, next.reading); arrivedLine = lineOf(section); }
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
  let stripWaits = $state(!thumbWidths.drawn(slug));
  const drawStrip = () => { stripWaits = false; };
  $effect.pre(() => { if (showingGrid || isAV) drawStrip(); });
  onMount(() => {
    const limit = setTimeout(drawStrip, 5000);
    return () => clearTimeout(limit);
  });

  // `$effect.pre`: the width must be settled before the column's first <img> exists.
  let stripWidth = $state(240);
  $effect.pre(() => {
    if (showingGrid) stripWidth = thumbWidths.forCards(slug);
    else if (showColumn && !stripWaits) stripWidth = thumbWidths.forColumn(slug);
  });

  let hiddenPanel = $state.raw<HiddenPanel | null>(null);
  let zoom = $state<number | null>(null); // no picture has opened yet
  let onMap = $state(false);
  const onZoom = (ratio: number, map: boolean) => { zoom = ratio; onMap = map; };
  let picture = $state.raw<{ zoomIn(): void; zoomOut(): void } | null>();
  let story = $state.raw<ReturnType<typeof import("./NarrativeReader.svelte").default> | null>();

  /** What the exhibit says of itself, once it is there. */
  export const facts = (): RightsFields | undefined => data ?? undefined;
  const PAGE_NAMES: Record<ExhibitPage, string> = { items: "Items", notes: "Notes", narrative: "Narrative", about: "About" };
  /** For the bar above the exhibit. Each part is read when the bar draws it. */
  export const bar = {
    /** The open item or the page, for the name of the browser's tab. The page that the exhibit opens with has its name alone. */
    get place() { return over ? item?.label : page === front ? undefined : PAGE_NAMES[page]; },
    get ready() { return !!data; },
    /** Out of the open item. */
    get up() { return over ? leaveItem : undefined; },
    get upHref() { return addressOf(page); },
    /** The pages with something on them. None when there is no other page to go to. */
    get pages() {
      const all: { label: string; href: string; here: "page" | "true" | undefined; back?: (() => void) | undefined }[] = [];
      for (const to of ["items", "notes", "narrative", "about"] as const) {
        if (!has(to)) continue;
        all.push({
          label: to === "items" && single ? "Item" : PAGE_NAMES[to], href: addressOf(to),
          here: page === to && !over ? "page" : over && to === "items" ? "true" : undefined, // an item is one of the Items
          // Where the open item was opened from this page, its link is the step back to the same place on it.
          back: over && page === to && itemFrom() !== undefined ? leaveItem : undefined,
        });
      }
      return all.length > 1 ? all : [];
    },
    /** How far in the picture is, and the way nearer and back. Null without a picture. */
    get zoom() { return !showsPicture || isAV || zoom === null ? null : { ratio: zoom, map: onMap, onin: () => (picture ?? story)?.zoomIn(), onout: () => (picture ?? story)?.zoomOut() }; },
    get hiddenPanel() { return showsPicture ? hiddenPanel : null; },
    get search() { return hasNotes && !notesPage ? () => openFinder() : null; },
    get citeKind() { return citeSubject.kind; },
    cite: () => { citeOpen = true; },
  };
</script>

<svelte:window onkeydown={thisReader.keys(onWindowKey)} />

{#snippet waitFor(part: { failed: boolean })}
  {#if part.failed}<Failed part text={EXHIBIT_FAILED} what="exhibit" />{:else}<Status text={OPENING_EXHIBIT} />{/if}
{/snippet}

<!-- What the visitor came for takes all the height but a message's. -->
<div class="exhibit" onscrollcapture={keepSoon} oninput={keepSoon} onchange={keepSoon}>
<p class="told" role="status">{itemId ? told : ""}</p>
{#if status === "loading"}
  <Status text={OPENING_EXHIBIT} />
{:else if status === "failed"}
  <Failed text="This exhibit couldn’t be loaded. The site that holds it may not answer, or its data may be damaged." what="exhibit" run={load} />
{:else if data && layout}
  {#if data.incomplete}
    <!-- Issue 23 (READPOLICY): an authored layer (a base/per-reading note sidecar, or readings.json) FAILED
         to load — a transient 5xx / torn file, NOT a genuine absence. A quiet, non-blocking status strip so
         the exhibit is never presented as complete when part of it silently dropped. `incomplete` is set by
         readExhibitTree's per-layer degrade across all three read surfaces. -->
    <Failed strip text="Some notes couldn’t be loaded. The others are here." />
  {/if}
  <!-- A panel over the exhibit is missing, not the exhibit: name it and leave the reading alone. -->
  {#each [[SearchOverlayLazy, "The note search"], [CitePanelLazy, "The share panel"]] as const as [panel, name] (name)}
    {#if panel.failed}<Failed strip part text={`${name} couldn’t be loaded.`} />{/if}
  {/each}
  {#if missing}<Notice text={`That ${missing} isn’t in this exhibit, so here is the exhibit.`} ondismiss={() => (missing = null)} />{/if}
  {#if item}
    <div class="item-screen">
      {#if showColumn}
        <ItemColumn {objects} currentId={itemId} thumbWidth={stripWidth} waiting={stripWaits} hrefOf={itemHref} onjump={openItem} />
      {/if}
      {#if isAV}
        <!-- Its state is that of one recording, so another item gets a new player. -->
        {#key item.id}
          {#if MediaPlayerLazy.current}
            <MediaPlayerLazy.current {slug} object={item} annotations={reading.annotationsOf(item.id)} session={reading} readings={data.readings}
              rights={objectRightsOf(item.id)} items={steps} {arriving} initialSelected={arrivedNote} initialSeek={t}
              onlocus={(l) => { locusNote = l.noteId; locusTime = l.t; locusRegion = null; }}
              onup={over ? leaveItem : undefined} onopenfinder={openFinder} onhidden={(panel) => (hiddenPanel = panel)} />
          {:else}{@render waitFor(MediaPlayerLazy)}
          {/if}
        {/key}
      {:else if ReaderLazy.current}
        <ReaderLazy.current bind:this={picture} {slug} object={item} canvasId={canvasIdOf(item.id)} annotations={reading.annotationsOf(item.id)} session={reading} readings={data.readings}
          rights={objectRightsOf(item.id)} items={steps} {arriving} initialSelected={arrivedNote} initialRegion={arrivedRegion}
          onlocus={(l) => { locusNote = l.noteId; locusRegion = l.xywh; locusTime = null; }} onsettled={stripWaits ? drawStrip : undefined}
          onup={over ? leaveItem : undefined} onopenfinder={openFinder} onzoom={onZoom} onhidden={(panel) => (hiddenPanel = panel)} />
      {:else}{@render waitFor(ReaderLazy)}
      {/if}
    </div>
  {:else if page === "narrative" && sections}
    {#if NarrativeReaderLazy.current}
      <NarrativeReaderLazy.current bind:this={story} {slug} objects={data.objects} annotationsByObject={data.annotationsByObject} readingAnnotationsByObject={data.readingAnnotationsByObject}
        session={reading} {sections} title={data.title} rights={exhibitRights} itemRights={objectRightsOf} readings={data.readings}
        initialSelected={arrivedNote} initialRegion={arrivedRegion} initialSection={arrivedSection} initialLine={arrivedLine} {arriving}
        onlocus={(l) => { locusSection = l.sectionId; arrivedSection = resolveSectionIndex(l.sectionId, sections ?? []); locusNote = l.noteId; locusRegion = l.xywh; }}
        onup={has("items") ? () => goToPage("items") : undefined} onopenfinder={openFinder} onzoom={onZoom} onhidden={(panel) => (hiddenPanel = panel)} />
    {:else}{@render waitFor(NarrativeReaderLazy)}
    {/if}
  {:else if page === "notes"}
    {#if NotesPageLazy.current}
      <NotesPageLazy.current bind:this={notesPage} title={data.title} {data} {objects} readings={data.readings} thumbWidth={thumbWidths.forCards(slug)} place={notesHere()} {arriving}
        hrefOf={noteHref} onkeep={keepNotes} onopen={findNote} />
    {:else}{@render waitFor(NotesPageLazy)}
    {/if}
  {:else if page === "about"}
    {#if AboutPageLazy.current}
      <AboutPageLazy.current {arriving} title={data.title} summary={data.summary} rights={exhibitRights} ofLibrary={libraryRights} publishedAt={data.publishedAt} />
    {:else}{@render waitFor(AboutPageLazy)}
    {/if}
  {:else}
    <ObjectGrid
      bind:this={grid}
      {arriving}
      title={data.title}
      summary={data.summary}
      objects={layout.objects}
      countOf={reading.noteCountOf}
      hrefOf={itemHref}
      onselect={openItem}
      rights={exhibitRights}
      bind:query={() => itemQuery, search}
      {...cameBack}
    />
  {/if}

  {#if citeOpen && CitePanelLazy.current}
    <CitePanelLazy.current
      label={citeData.label}
      kind={citeSubject.kind}
      page={citeSubject.kind === "exhibit" ? bar.place : undefined}
      link={citeData.link}
      noLink={citeData.noLink}
      unsure={host.unsure}
      cited={citeData.cited}
      exhibit={citeData.exhibit}
      manifest={manifestAt}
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
        exhibitTitle={data.title}
        objects={layout.objects}
        {sections}
        readings={data.readings}
        initialTag={finderTag}
        hrefOf={noteHref}
        onselect={findNote}
        onclose={() => (finderOpen = false)}
      />
    {/if}
  {/if}
{/if}
</div>

<style>
  .exhibit { position: relative; display: flex; flex-direction: column; height: 100%; min-height: 0; }
  .exhibit > :global(*) { flex: 1 1 auto; min-height: 0; }
  .exhibit > :global(:is(.status.strip, .notice)) { flex: none; }
  .item-screen { display: flex; }
  .item-screen > :global(:is(.reader, .player)) { flex: 1; min-width: 0; height: auto; }
</style>
