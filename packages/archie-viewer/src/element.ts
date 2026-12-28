// <archie-viewer> — the embeddable read-only custom element (ADR-0019).
//
// INSTANCE-CONTEXT SEAM (Phase-4): EVERY piece of load + view state lives on the element instance
// (private fields below), never a module global. Two <archie-viewer> tags on one page own independent
// libraries — the load seam (load.ts) is pure over its `LoadedLibrary`, and the element threads that
// state through its own fields. This is the divergence from apps/viewer/published.ts (which keeps
// portableFs/liveFs as module singletons — one library per tab).
//
// RENDER: plain DOM into an OPEN shadow root (donor markup: apps/viewer Gallery.svelte / ObjectGrid.svelte
// / EmptyHall.svelte — structure ported, NOT the Svelte components, so no Svelte runtime in the bundle).
// Opening an object LAZY-imports ./reader.js (createReadOnlyMount) so OSD weight stays out of the
// gallery path.
//
// ATTRIBUTES (reflected to properties, reactive via attributeChangedCallback → re-render):
//   src           — URL of a `.archie.zip` (or a published-tree base). Absent → the drop/open zone.
//   target        — a native-route address (parseRoute); applied after load (degrade-upward, ADR-0021).
//   iiif-content  — a IIIF Presentation 3 Content State (base64url, ADR-0022, realizing ADR-0021's
//                   deferred-additive interop note): the interop deep-link. Decoded (render-core deeplink.ts decodeContentState),
//                   its referenced Canvas/Manifest IRI matched to a loaded object/exhibit, then applied
//                   through the SAME resolveExhibitTarget path with degrade-upward. PRECEDENCE: a native
//                   `target` WINS — `iiif-content` is the interop fallback, only consulted when `target`
//                   is absent. Foreign/unknown → gallery; malformed → gallery (never an error).
//   offline       — BOOLEAN attr (presence = on): block remote resource loads; changes rebuild the view immediately.
//   show-unlisted — BOOLEAN attr (presence = on): include `unlisted` exhibit cards in the GALLERY LISTING
//                   (Archie-f735). Default (absent) hides them — the same UNLISTED lever the viewer hall
//                   honors (render-core iiif/exhibits.ts `ExhibitCard.unlisted`), applied to the embed's
//                   own gallery grid. Only the listing filters: direct opening of an unlisted exhibit via
//                   `target`/`iiif-content` (or a card click once shown) is UNAFFECTED — reachability is
//                   unchanged either way.

// `validateArchieMarker` is a VALUE import, and safe on the eager path: marker.ts is pure JSON
// validation with no canvas graph behind it, and @render/core is already statically imported here.
// The rule that governs this file's static edges is .claude/rules/archie-viewer-eager-closure.md —
// `node build.mjs --check` is what proves the closure did not grow.
import { ResourcePolicy, releaseMedia } from "@render/reader/resource-policy";
import { escapeHtml, parseRoute, thumbnailCandidates, licenseLabel, metadataRows, validateArchieMarker, withXywhHead, type Filesystem, type ViewerRoute, type ExhibitsJson, type AObject, type PortableExhibit, type RightsFields, type W3CAnnotation } from "@render/core";
// Type-only (erased): naming the reader's surface costs the eager graph nothing. A VALUE import from
// either module is the leak — .claude/rules/archie-viewer-eager-closure.md.
import type { EmbedReader } from "./reader.js";
import type { NoteCard } from "./note-card.js";
import type { ReadingLayer } from "./reading-layer.js";
import type { ReaderChrome } from "./reader-chrome.js";
import type { NarrativeAside } from "./narrative.js";
import { TOKENS_CSS } from "./tokens.js";
import {
  SRC_MAX_BYTES,
  openFilesystem,
  openLibraryFromFile,
  openLibraryFromSrc,
  readExhibit,
  type LoadedLibrary,
} from "./load.js";
// From reader-guards.js, NOT reader.js: this is a VALUE import on the eager path (the `instanceof`
// at the openObject catch), so importing it from reader.js would put OSD in the entry's static graph
// and undo the lazy `await import("./reader.js")` below.
import { OfflineRemoteBlockedError } from "./reader-guards.js";
import type { AvPlayerSurface } from "./av-player.js";
import { resolveExhibitTarget, sectionFragmentOf, type ResolvedTarget } from "./target-resolve.js";
import { resolveContentState } from "@render/reader/content-state";
import { embedHeightMessage, heightToPost, isFramed } from "@render/reader/embed-autogrow";
import { encodeContentState } from "@render/core";

type View =
  /** `unavailable` = the page's own `src` failed: a visitor has no file to give, so there is no drop zone. */
  | { kind: "empty"; error?: string; unavailable?: boolean }
  | { kind: "loading" }
  | { kind: "gallery"; cold?: boolean }
  | { kind: "exhibit"; exhibit: PortableExhibit; error?: string }
  /** `section` present ⇒ the NARRATIVE reading of the exhibit (V88): same canvas, spine in the pane. */
  | { kind: "reader"; exhibit: PortableExhibit; object: AObject; section?: number };

const MEDIA_FAILURE = "Couldn't load this media item.";
/** The controls that a view builds again when they are used. */
const REBUILT = ["data-act", "data-section", "data-reading", "data-note"];
const OFFLINE_SRC = "This viewer is offline and can't fetch a library from a URL.";
/** The Viewer's sentence for the same fault (apps/viewer ExhibitView.svelte). */
const partialHtml = (exhibit: PortableExhibit): string =>
  exhibit.incomplete ? `<p class="partial" role="status">Some notes couldn’t load — showing what’s available.</p>` : "";

// Component CSS, written AGAINST the shared token layer (TOKENS_CSS, tokens.ts) — never against
// literals. Every colour, radius, shadow, step of the type scale and unit of space below resolves to
// a custom property the shell defines in the SAME file it reads itself. That is what V9/V31/V69 were:
// this block used to hold `#f6efe9`, `#d2641e`, `system-ui` and square white cards, which is a second
// (drifted) design system, not a lighter one. The component RULES stay local — the embed has no
// Svelte components to share, and anvil's `applyThemeProps` draws the same line (shared property
// writes, per-caller reset).
const TEMPLATE_STYLES = `
  /* The page's own text style comes in through the host: a shadow root stops selectors, not inheritance.
     And our ink is dark, so it needs our ground: on a dark page the title, the way back and the credit could
     not be read. The page can still set any of these on the element itself. */
  :host {
    display: block; position: relative; min-height: 320px;
    font-family: var(--font-body); font-style: normal; font-weight: 400; line-height: normal; letter-spacing: normal; word-spacing: normal;
    text-align: start; text-indent: 0; text-transform: none; text-shadow: none; white-space: normal;
    color: var(--ink-canvas-primary); background: var(--surface-canvas);
  }
  .wrap { min-height: inherit; }
  .empty { display: grid; place-items: center; min-height: 320px; padding: var(--space-8); text-align: center; background: var(--surface-canvas); }
  .empty .frame { max-width: 30rem; padding: var(--space-10) var(--space-8); border: 1px dashed var(--border-canvas-emphasis); border-radius: var(--radius-md); }
  .empty h1 { font-family: var(--font-display-2); font-weight: 400; font-size: 2rem; margin: 0 0 var(--space-2); }
  .empty button { font: inherit; font-family: var(--font-ui); padding: var(--space-3) var(--space-6); border: none; border-radius: var(--radius-sm); background: var(--accent); color: var(--ink-on-accent); cursor: pointer; }
  .empty button:hover { background: var(--accent-hover); }
  .empty .err { color: var(--semantic-error); margin-top: var(--space-3); }
  .intro .cold { background: var(--accent-2-muted); padding: var(--space-2) var(--space-3); border-radius: var(--radius-sm); font-size: .85rem; }
  .grid { list-style: none; margin: 0; padding: var(--space-8); display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: var(--space-5); }
  .grid button { display: flex; flex-direction: column; text-align: left; width: 100%; padding: 0; border: none; border-radius: var(--radius-md); overflow: hidden; background: var(--surface-canvas-raised); cursor: pointer; color: inherit; }
  .grid .cover { width: 100%; aspect-ratio: 3/2; object-fit: cover; background: var(--surface-canvas-overlay); display: grid; place-items: center; color: var(--ink-canvas-muted); }
  .grid .cover .glyph { font-size: 1.8rem; line-height: 1; align-self: end; }
  .grid .cover .kind { align-self: start; font-size: .85rem; }
  .grid .caption { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-1); }
  .grid .title { font-family: var(--font-display-2); font-size: 1.2rem; }
  .grid .count, .grid .desc { font-size: .85rem; color: var(--ink-canvas-secondary); }
  header.intro { padding: var(--space-8) var(--space-8) 0; }
  .intro .cold { display: inline-block; margin: 0 0 var(--space-2); }
  header.intro h1 { font-family: var(--font-display-2); font-weight: 400; margin: 0 0 var(--space-2); }
  .topbar { display: flex; gap: var(--space-3); padding: var(--space-3) var(--space-8); align-items: center; }
  .topbar button { font: inherit; font-family: var(--font-ui); font-size: var(--text-ui-sm); padding: var(--space-2) var(--space-4); border: 1px solid var(--border-canvas-emphasis); border-radius: var(--radius-sm); background: transparent; color: inherit; cursor: pointer; }
  .topbar button:hover { color: var(--accent-2); border-color: var(--accent-2); }
  .topbar .title { font-family: var(--font-display-2); font-size: 1.05rem; }
  /* The reader is a canvas STAGE + a reading pane (the shell's Reader.svelte proportions in plain DOM).
     The pane is where the note LIST and the object stepper mount — see reader-chrome.ts, which is lazy.

     THE STAGE IS A COLUMN, and that is ADR-0019's layout row honoured on this side of the contract:
     the reading legend takes .reader-dock above the canvas and the note card takes .reader-note below
     it, so neither is ever on the image. Both used to be position:absolute over .reader-surface — the
     legend at its top-left, the card at its bottom-right, offset above the OSD locator by a MEASURED
     --archie-locator-h. That measurement is gone with the overlap.

     The cost is real and it lands hardest here, which the ruling named and accepted: a small embed is
     short before it is narrow, and two docked bars come out of the image's height. :empty on both rows
     is what keeps the bill at zero until there is something to show — an object with no readings pays
     nothing for the legend, and the note row exists only while a note is open. */
  /* An open object takes what the top bar leaves of the height that the page gave the element, so it never runs
     over the page below. The bar grows with its title and credit, so the layout measures it. The basis is the
     height when the page gives none. */
  .wrap:has(> .reader) { display: flex; flex-direction: column; height: 100%; }
  .reader { display: flex; align-items: stretch; width: 100%; flex: 1 1 max(70vh, 320px); min-height: 0; }
  .reader-stage { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; min-height: 0; }
  .reader-surface { position: relative; flex: 1 1 auto; min-width: 0; min-height: 0; background: var(--moss-shadow); }
  .reader-dock { flex: none; }
  .reader-dock:not(:empty) { padding: var(--space-2) var(--space-4); background: var(--surface-canvas); border-bottom: 1px solid var(--border-canvas); }
  .reader-note { flex: none; max-height: 38%; min-height: 0; overflow: auto; }
  .reader-note:not(:empty) { border-top: 1px solid var(--border-canvas); }
  /* The pane RESERVES its width from the first paint, before the lazy chrome lands in it. It used to
     collapse while empty, so mounting the chrome shrank the canvas and every region overlay jumped —
     measured as a moving hit target (a click computed against the pre-mount layout landed on nothing).
     An unstyled-but-sized pane for one frame is the correct trade against reflowing the image. */
  .reader-aside { flex: 0 0 clamp(280px, 33%, 460px); overflow-y: auto; background: var(--surface-paper); border-left: 1px solid var(--border-paper); }
  /* Stacked: the picture and the text share the height, and both stay on the screen. A finger on the picture moves
     the picture, not the page, so text below a tall one could not be reached. An open note takes its room from
     the text (apps/viewer stacked.css does the same). */
  @media (max-width: 720px) {
    .topbar { flex-wrap: wrap; gap: var(--space-2) var(--space-3); padding-inline: var(--space-4); }
    .topbar .credit.credit { flex-basis: 100%; margin-left: 0; }
    .reader { flex-direction: column; flex-basis: max(80svh, 420px); }
    .reader-stage { flex: 9 1 0; }
    .reader-stage:has(.archie-note-card:not([hidden])) { flex-grow: 20; }
    .reader-aside { flex: 11 1 0; min-height: 0; border-left: none; border-top: 1px solid var(--border-paper); }
  }
  .notice { padding: var(--space-8); text-align: center; color: var(--ink-canvas-secondary); }
  .reader-surface .notice { color: var(--ink-on-accent); }
  /* Over the canvas, and never in its way. It comes in late, so an image that is there at once shows no flash. */
  .reader-surface .loading { position: absolute; inset: 0; z-index: 1; margin: 0; display: grid; place-items: center; pointer-events: none; font-family: var(--font-ui); font-size: var(--text-ui-sm); color: var(--ink-on-accent); animation: archie-loading .2s .3s backwards; }
  @keyframes archie-loading { from { opacity: 0; } }
  .partial { margin: 0; padding: var(--space-2) var(--space-8); font-size: .85rem; color: var(--ink-canvas-secondary); }
  .err { padding: 0 var(--space-8); color: var(--semantic-error); }
  /* Credit line (V105) — apps/viewer Credit.svelte's idiom in plain DOM: one quiet mono line, plus an
     ⓘ disclosure carrying the licence and the descriptive metadata. IIIF makes requiredStatement a
     MUST-display, so the line itself is never behind the disclosure. <details> rather than a wired
     button: the open/close and the a11y semantics are the platform's, and the embed adds no listener. */
  .credit { display: inline-flex; align-items: baseline; gap: var(--space-2); position: relative; font-family: var(--font-mono); font-size: .72rem; letter-spacing: .06em; line-height: 1.5; color: var(--ink-canvas-secondary); }
  .credit .line { font-style: normal; }
  .credit details { display: inline; }
  .credit summary { cursor: pointer; list-style: none; padding: 6px; margin: -6px; font-size: .85rem; line-height: 1; opacity: .7; }
  .credit summary::-webkit-details-marker { display: none; }
  .credit summary:hover { opacity: 1; color: var(--accent-2); }
  .credit .panel {
    position: absolute; z-index: 20; top: 1.5rem; left: 0; min-width: 16rem; max-width: 24rem;
    display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3) var(--space-4);
    background: var(--surface-canvas-raised); color: var(--ink-canvas-primary); border-radius: var(--radius-sm); box-shadow: var(--shadow-lift-low);
  }
  .credit .panel p { margin: 0; display: flex; flex-direction: column; gap: 2px; font-family: var(--font-body); font-size: .82rem; line-height: 1.6; }
  .credit .panel .k { font-family: var(--font-mono); font-size: .62rem; font-weight: 500; letter-spacing: .18em; text-transform: uppercase; color: var(--ink-canvas-muted); }
  .credit .panel .v { color: var(--ink-canvas-primary); }
  .credit .panel a { color: var(--accent-2-paper); }
  header.intro .credit { margin: 0 0 var(--space-2); }
  .topbar .credit { margin-left: auto; }
`;

export class ArchieViewerElement extends HTMLElement {
  static get observedAttributes(): string[] {
    return ["src", "target", "iiif-content", "offline", "show-unlisted"];
  }

  // --- INSTANCE state (the per-element seam — no module globals) -------------------------------
  #root: ShadowRoot;
  #library: LoadedLibrary | null = null;
  #view: View = { kind: "empty" };
  /** The image reader, held from before its picture is there (reader.ts EmbedReader). */
  #surface: EmbedReader | null = null;
  /** The reader's lazy chrome — note list + object nav + reading legend (reader-chrome.ts). */
  #chrome: ReaderChrome | null = null;
  /** The narrative spine's pane, mounted instead of the chrome on a narrative reading (narrative.ts). */
  #narrative: NarrativeAside | null = null;
  /** The READING LAYER (Phase 7 collapse): ONE controller owning the active reading id, the note
   *  projection, the colour map and the canvas repaint. The lifetime rules live in
   *  reading-layer.ts as code, not prose: the layer PERSISTS across objects (stepping objects
   *  re-binds its projection via setObject) and RESETS across exhibits (#openExhibit drops it and
   *  creates a fresh one — the layer is exhibit-scoped by construction). Both halves are asserted by
   *  recipes/smoke.mjs ("a reading survives stepping to the next object (V56)" / "a Reading does not
   *  follow you into another exhibit (V56)").
   *
   *  The surfaces own their note cards:
   *  reader.ts's EmbedReaderSurface and av-player.ts's AvPlayerSurface both expose `openNote(id)`. */
  #reading: ReadingLayer | null = null;
  /** The AV player surface for a sound/video object — mounted instead of OSD, torn down like #surface. */
  #avSurface: AvPlayerSurface | null = null;
  /** The note card alone, when neither half above could be mounted (offline, or its script did not arrive). */
  #textOnly: NoteCard | null = null;
  /** The open note. The list, the surface and the text arrive in any order: each reads this when it lands. */
  #selected: string | null = null;
  /** Monotonic load token — a newer load() invalidates an in-flight older one (rapid src changes). */
  #loadSeq = 0;
  #loadAbort = new AbortController();
  #navigation = new AbortController();
  #asideSeq = 0;
  /** Selector of the control that had the keyboard when its pane was taken down. */
  #held: string | null = null;

  /** Every destination owns cancellation and teardown, including gallery and failed addresses. */
  #beginNavigation(): AbortSignal {
    this.#holdFocus();
    this.#navigation.abort();
    this.#navigation = new AbortController();
    this.#teardownSurface();
    return this.#navigation.signal;
  }

  #leaveReader(view: View): void {
    this.#beginNavigation();
    this.#setView(view);
  }

  #resources(): ResourcePolicy { return new ResourcePolicy(this.offline); }

  /** Offline changes apply now: cancel old downloads, then rebuild the current view under the policy. */
  #refreshResources(): void {
    const view = this.#view;
    if (this.offline) this.#loadAbort.abort();
    if (!this.offline && this.src && !this.#library?.fs) { void this.#load(); return; }
    if (view.kind === "reader") {
      void this.#openObject(view.exhibit, view.object, undefined, view.section);
    } else {
      this.#beginNavigation();
      this.#render();
    }
  }
  /** Set once connected, so attribute changes BEFORE connection don't double-load on connect. */
  #connected = false;
  // --- Embed auto-grow (DIVERGENCES §5): post rendered height to the parent so an iframe can size to it.
  #resizeObserver: ResizeObserver | null = null;
  #growRaf = 0;
  #lastPostedHeight: number | null = null;

  constructor() {
    super();
    this.#root = this.attachShadow({ mode: "open" });
  }

  // --- reflected attribute ⇄ property properties (reactive) ------------------------------------
  get src(): string | null { return this.getAttribute("src"); }
  set src(v: string | null) { v == null ? this.removeAttribute("src") : this.setAttribute("src", v); }

  get target(): string | null { return this.getAttribute("target"); }
  set target(v: string | null) { v == null ? this.removeAttribute("target") : this.setAttribute("target", v); }

  /** IIIF Content State (base64url, ADR-0022) — the interop deep-link. Reflected; native `target` wins. */
  get iiifContent(): string | null { return this.getAttribute("iiif-content"); }
  set iiifContent(v: string | null) { v == null ? this.removeAttribute("iiif-content") : this.setAttribute("iiif-content", v); }

  /** Boolean attribute: presence = offline on. */
  get offline(): boolean { return this.hasAttribute("offline"); }
  set offline(v: boolean) { v ? this.setAttribute("offline", "") : this.removeAttribute("offline"); }

  /** Boolean attribute: presence = include `unlisted` exhibit cards in the gallery listing (Archie-f735).
   *  Default (absent) hides them; reachability by direct target/iiif-content is never gated by this. */
  get showUnlisted(): boolean { return this.hasAttribute("show-unlisted"); }
  set showUnlisted(v: boolean) { v ? this.setAttribute("show-unlisted", "") : this.removeAttribute("show-unlisted"); }

  connectedCallback(): void {
    this.#connected = true;
    void this.#load();
    this.#startAutogrow();
  }

  disconnectedCallback(): void {
    this.#connected = false;
    ++this.#loadSeq;
    this.#loadAbort.abort();
    this.#beginNavigation();
    this.#library?.revoke();
    this.#stopAutogrow();
  }

  // --- Embed auto-grow ------------------------------------------------------------------------------
  // Only inside an iframe (a top-level page sizes itself). Observe the HOST element — a STABLE target
  // whose height reflects the shadow content across every view (the shadow tree is re-rendered wholesale,
  // so observing an inner node would break on each render). rAF-coalesce so pan/zoom / reflow bursts post
  // at most once per frame; heightToPost skips the reader view (avoids the 70vh feedback loop) + no-op posts.
  #startAutogrow(): void {
    if (this.#resizeObserver || typeof ResizeObserver === "undefined" || !isFramed(window)) return;
    this.#resizeObserver = new ResizeObserver(() => this.#scheduleGrow());
    this.#resizeObserver.observe(this);
  }

  #scheduleGrow(): void {
    if (this.#growRaf) return; // a post is already queued for this frame
    this.#growRaf = requestAnimationFrame(() => {
      this.#growRaf = 0;
      const h = heightToPost({ viewKind: this.#view.kind, height: this.offsetHeight, lastPosted: this.#lastPostedHeight });
      if (h === null) return;
      this.#lastPostedHeight = h;
      // targetOrigin "*": the payload is a single non-sensitive height integer, and the parent's origin is
      // unknowable from inside a (possibly sandboxed, cross-origin) iframe. The parent validates the
      // sender by `event.source` (its own iframe window) + the namespaced message type — not by origin.
      // Discriminator = the element's `id` only (NOT `src`): in the recommended wrapper-page pattern `src`
      // is a URL the embedding parent can't otherwise see, and the snippet matches by `event.source` anyway.
      window.parent.postMessage(embedHeightMessage(h, this.id || ""), "*");
    });
  }

  #stopAutogrow(): void {
    this.#resizeObserver?.disconnect();
    this.#resizeObserver = null;
    if (this.#growRaf) { cancelAnimationFrame(this.#growRaf); this.#growRaf = 0; }
  }

  attributeChangedCallback(name: string, oldVal: string | null, newVal: string | null): void {
    if (oldVal === newVal) return;
    if (!this.#connected) return; // connectedCallback runs the first load
    if (name === "src") void this.#load(); // a new src re-opens from scratch
    else if (name === "target") this.#applyAddress(); // re-route within the loaded library
    else if (name === "iiif-content") this.#applyAddress(); // interop deep-link change → re-route
    else if (name === "show-unlisted" && this.#view.kind === "gallery") this.#render(); // re-filter the listing in place
    else if (name === "offline") this.#refreshResources();
  }

  // --- LOAD: src → fetch/open; no src → drop zone. State on the instance. ----------------------
  async #load(): Promise<void> {
    const src = this.src;
    if (src) return this.#adopt(() => this.#openSrc(src), src);

    ++this.#loadSeq; // supersede any load still in flight for the src that was removed
    this.#loadAbort.abort();
    this.#loadAbort = new AbortController();
    this.#beginNavigation();
    this.#library?.revoke();
    this.#library = null;
    this.#setView({ kind: "empty" });
  }

  /** Open the `src` — offline blocks a remote fetch entirely. */
  async #openSrc(src: string): Promise<LoadedLibrary> {
    if (!this.#resources().allows(src)) {
      throw new Error(OFFLINE_SRC);
    }
    const signal = this.#loadAbort.signal;
    const fetchImpl: typeof fetch = (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (!this.#resources().allows(url)) return Promise.reject(new Error(OFFLINE_SRC));
      return globalThis.fetch(input, { ...init, signal });
    };
    return openLibraryFromSrc(src, SRC_MAX_BYTES, fetchImpl);
  }

  /** The load body, shared by `src` loads and every public opener (`openFile`, `openLibraryFs`).
   *  Sequenced by `#loadSeq` so a superseding open discards the loser's library instead of
   *  clobbering the winner's. `src` is given when the page, not the visitor, chose the library: then a
   *  failure is the page author's to repair, so the reason goes to the console and the visitor gets a notice. */
  async #adopt(open: () => Promise<LoadedLibrary>, src?: string): Promise<void> {
    const seq = ++this.#loadSeq;
    this.#loadAbort.abort();
    this.#loadAbort = new AbortController();
    this.#beginNavigation();
    this.#library?.revoke();
    this.#library = null;
    this.#setView({ kind: "loading" });
    try {
      const lib = await open();
      if (seq !== this.#loadSeq) { lib.revoke(); return; }
      this.#library = lib;
      this.#setView({ kind: "gallery" });
      this.#applyAddress();
    } catch (e) {
      if (seq !== this.#loadSeq) return;
      const reason = e instanceof Error ? e.message : "Couldn't open the library.";
      if (src === undefined) { this.#setView({ kind: "empty", error: reason }); return; }
      console.error(`archie-viewer: couldn't open the library at ${src} —`, e);
      this.#setView({ kind: "empty", unavailable: true, error: reason === OFFLINE_SRC ? reason : "This library can’t be shown right now." });
    }
  }

  /** The drop/file-pick handler calls THIS — the no-src load seam. Public-ish (used by the drop UI and
   *  exercised by tests): open a dropped File into this instance's library, then show the gallery. */
  async openFile(file: Blob): Promise<void> {
    return this.#adopt(() => openLibraryFromFile(file));
  }

  /**
   * Open an ALREADY-BUILT published tree IN-PROCESS — the Studio preview door (archie-ux Q-6).
   *
   * Studio holds the whole tree in memory the moment it publishes (`buildZipFs`), so preview hands
   * over the `Filesystem` itself: no `toZip()` (which builds a second full copy — publish-flows
   * records the ≈2× peak that OOMs a tab on large libraries), no Blob, and crucially no URL. A
   * `blob:` src would be refused on desktop anyway: the Tauri CSP allows `https:` on `connect-src`
   * but NOT `blob:` (.claude/rules/tauri-csp.md), which is why IIIF `info.json` is fetched as parsed
   * JSON rather than through the blob trick. Handing the object over sidesteps that entirely.
   *
   * The ADR-0020 marker is STILL validated. A first-party caller is not a reason to skip the check —
   * preview catching a malformed publish is exactly the value, and an unvalidated bad tree would
   * render as an empty gallery ("nothing authored") rather than an error ("this artifact is broken").
   */
  async openLibraryFs(fs: Filesystem): Promise<void> {
    return this.#adopt(async () => {
      await validateArchieMarker(fs);
      return openFilesystem(fs);
    });
  }

  // --- ADDRESS dispatch: native `target` vs `iiif-content` (PRECEDENCE: native target WINS) -----------
  // ADR-0021 precedence: a native cite-ladder `target` is authoritative; `iiif-content` is the interop
  // FALLBACK, consulted only when `target` is absent. Both degrade upward to the gallery, never error.
  #applyAddress(): void {
    this.#beginNavigation();
    if (!this.#library) return;
    if (this.target) { this.#applyTarget(); return; } // native wins
    if (this.iiifContent) { void this.#applyContentState(this.iiifContent); return; }
    this.#setView({ kind: "gallery" });
  }

  // --- IIIF CONTENT STATE: the interop deep-link (ADR-0021 deferred-additive, ADR-0022 codec) ---------
  // Decode → match the referenced Canvas/Manifest IRI to a loaded object/exhibit (content-state.ts, PURE)
  // → feed the recovered internal ViewerRoute into the SAME #openExhibit/resolveExhibitTarget path the
  // native ladder uses, so a region/time fragment rides the same surface-fit machinery. DEGRADE-UPWARD:
  // malformed OR foreign/unknown IRI → null → the gallery (cold), never an error. The per-slug exhibit
  // loader is the element's lazy readExhibit (zip/tree divergence lives on LoadedLibrary).
  async #applyContentState(encoded: string): Promise<void> {
    const lib = this.#library;
    if (!lib) return;
    const signal = this.#navigation.signal;
    let route: ViewerRoute | null;
    try {
      route = await resolveContentState(encoded, lib.gallery, async (slug) => {
        signal.throwIfAborted();
        const { exhibit, lib: nextLib } = await readExhibit(lib, slug);
        if (signal.aborted) { nextLib.revoke(); signal.throwIfAborted(); }
        this.#library = nextLib; // thread the (possibly blob-augmented) library forward, like #openExhibit
        return exhibit;
      });
    } catch (e) {
      // Any unexpected failure in the resolve degrades upward, never throws out — the degrade itself
      // is correct, but it was previously silent (SILENCE row, tend Issue 4): log so a malformed
      // iiif-content address is at least debuggable.
      console.warn("archie-viewer: couldn't resolve the IIIF Content State address", e);
      route = null;
    }
    if (signal.aborted) return; // superseded by a newer address/load
    if (!route || route.view === "gallery") {
      // malformed / foreign / unknown → the gallery, flagged cold (the nearest existing ancestor).
      this.#setView({ kind: "gallery", cold: true });
      return;
    }
    void this.#openExhibit(route.slug, route);
  }

  // --- TARGET: the FULL cite-ladder address applied after load (ADR-0018 ladder + ADR-0021 degrade) -
  // Two rungs live HERE (above the per-exhibit resolver): no-library / unknown-slug → the Gallery (the
  // nearest existing ancestor). Once the exhibit loads, `#openExhibit` hands it to `resolveExhibitTarget`
  // (target-resolve.ts) which picks object/grid + fragment/select and reports any deeper degrade.
  #applyTarget(): void {
    if (!this.#library) return;
    const target = this.target;
    if (!target) return;
    const route: ViewerRoute = parseRoute(target);
    if (route.view === "gallery") { this.#setView({ kind: "gallery" }); return; }

    const exists = this.#library.gallery.exhibits.some((e) => e.slug === route.slug);
    if (!exists) {
      // DEGRADE UPWARD (ADR-0021): an unknown slug points past this library → the Gallery, flagged cold.
      this.#setView({ kind: "gallery", cold: true });
      return;
    }
    void this.#openExhibit(route.slug, route);
  }

  async #openExhibit(slug: string, route?: ViewerRoute): Promise<void> {
    if (!this.#library) return;
    // A Reading id is EXHIBIT-scoped (`{slug}/readings.json`), so it cannot mean anything in the next
    // exhibit — and if two exhibits happened to share an id like "cipher", carrying it would silently
    // activate a layer the visitor never chose. Dropping the layer here, where the exhibit changes,
    // IS the reset (reading-layer.ts's rule is encoded in the fresh instance); stepping OBJECTS
    // inside one exhibit deliberately keeps it (see reading-layer.ts).
    const signal = this.#beginNavigation();
    this.#reading = null;
    try {
      const { exhibit, lib } = await readExhibit(this.#library, slug);
      if (signal.aborted) { lib.revoke(); return; }
      this.#library = lib;
      // The READING LAYER for this exhibit — one controller owning the projection (which notes,
      // which colours, base colour) and the repaint/rebuild hooks. Created HERE (exhibit boundary,
      // reset rule) and re-bound per object by #openObject's setObject (persist rule). LAZY: the
      // module imports reader-chrome + render-core query helpers, so it stays out of the entry's
      // static closure (.claude/rules/archie-viewer-eager-closure.md).
      const { createReadingLayer } = await import("./reading-layer.js");
      if (signal.aborted) return;
      this.#reading = createReadingLayer({
        exhibit,
        // The canvas repaint: the mount's style channel recolours every mark at draw time, so
        // repainting IS recolouring.
        onRepaint: (notes) => this.#surface?.showAnnotations(notes),
        // The list AND the legend both describe the layer, so they are rebuilt; the canvas is not.
        onRebuild: () => {
          const v = this.#view;
          if (v.kind !== "reader") return;
          this.#holdFocus();
          this.#chrome?.destroy();
          this.#chrome = null;
          void this.#mountAside(v.exhibit, v.object, v.section);
        },
      });
      // Run the cite-ladder resolver: note/section/object/region/time → an object+fragment, or a
      // degrade-upward to the exhibit grid. A bare exhibit route (or no route) shows the grid.
      const resolved: ResolvedTarget =
        route && route.view === "exhibit" ? resolveExhibitTarget(exhibit, route) : { kind: "exhibit" };
      this.#applyResolved(exhibit, resolved);
    } catch (e) {
      if (signal.aborted) return;
      // Previously logged-and-lost (SILENCE row, tend Issue 4): console.error only, the visitor saw a
      // bare empty grid with no indication anything failed. The view says so; the reason, which can be
      // the browser's own ("Failed to fetch"), is for the page's author.
      this.#setView({ kind: "exhibit", exhibit: { slug, title: slug, objects: [] } as unknown as PortableExhibit, error: "This exhibit can’t be shown right now." });
      console.error("archie-viewer: couldn't open exhibit", slug, e);
    }
  }

  /** Land the resolved target: open the object (carrying the select/fragment to apply post-mount) or
   *  show the exhibit itself. `degraded` is informational (the grid is the nearest ancestor either way);
   *  it could drive a per-exhibit cold notice — kept minimal here (the Gallery cold flag covers the
   *  unreachable-slug case; a deeper-than-reachable cite still lands sensibly on the grid). */
  #applyResolved(exhibit: PortableExhibit, resolved: ResolvedTarget): void {
    if (resolved.kind === "object" && resolved.objectId) {
      const obj = exhibit.objects.find((o) => o.id === resolved.objectId);
      // object-not-found is already mapped to kind:"exhibit" by the resolver; this guard is belt-and-braces.
      if (obj) { void this.#openObject(exhibit, obj, resolved, resolved.section); return; }
    }
    // ADR-0016: an exhibit with sections LEADS with its narrative, and the grid is the index behind it.
    // Only arrivals pass through here; stepping back out of a reader sets the grid itself.
    if ((exhibit.sections?.length ?? 0) > 0) { void this.#openNarrativeSection(exhibit, 0); return; }
    this.#setView({ kind: "exhibit", exhibit });
  }

  // --- READER: lazy-import the deep-zoom mount only when an object opens ------------------------
  // `resolved` (optional) carries a cite-ladder fragment/select to apply ONCE the surface mounts: a
  // note's raw `selectId` (select+fit via the overlay nav contract) and/or a media fragment.
  async #openObject(
    exhibit: PortableExhibit,
    object: AObject,
    resolved?: ResolvedTarget,
    section?: number,
  ): Promise<void> {
    const signal = this.#beginNavigation();
    this.#setView({ kind: "reader", exhibit, object, ...(section !== undefined ? { section } : {}) });
    const host = this.#root.querySelector<HTMLElement>(".reader-surface");
    if (!host) return;

    // The READING LAYER follows the object (Phase 7 collapse). setObject re-binds the projection —
    // which notes, which colours — to THIS object while the ACTIVE READING persists (the V56 step
    // rule, asserted in reading-layer.ts). It runs BEFORE any surface mounts, so the colour map the
    // mount's style resolver reads can never be the previous object's (or null) — the ordering
    // hazard that once shipped V56 (the map built in #mountAside, AFTER the canvas, so every mark
    // took base grey) is structurally impossible: the projection and the repaint share one handle.
    const reading = this.#reading;
    reading?.setObject(object.id, resolved?.readingId);

    // THE TEXT DOES NOT WAIT FOR THE PICTURE, NOR THE PICTURE FOR THE TEXT. The pane needs only what the
    // exhibit already gave us; an image server can take a minute to answer, or never answer. Both halves
    // start here, and #mountAside never rejects, so neither can stop the other: when the picture fails,
    // the pane is still the way out. apps/viewer does the same (render-svelte Canvas.svelte mounts itself,
    // beside a sidebar that is already there).
    const isAv = object.mediaType === "sound" || object.mediaType === "video";
    // An image's cited note is opened by id below. A recording's arrival is the player's (initialSelect).
    this.#selected = isAv ? null : (resolved?.selectId ?? null);
    const aside = this.#mountAside(exhibit, object, section);

    // MEDIUM BRANCH (ADR-0019 AV): a sound/video object mounts the plain-DOM AV player (native
    // <audio>/<video> + cue band + note-card), NOT OSD. image (and unknown) → the OSD reader.
    // Both paths are LAZY-imported so the gallery bundle ships neither until an object opens.
    try {
      if (isAv) await this.#openAvObject(host, exhibit, object, resolved, signal);
      else await this.#openImageObject(host, object, resolved, signal);
    } catch (e) {
      if (signal.aborted) return;
      if (e instanceof OfflineRemoteBlockedError) host.innerHTML = `<p class="notice">${escapeHtml(e.message)}</p>`;
      else this.#showMediaFailure(host, object, e);
    }
    if (!signal.aborted && !this.#surface && !this.#avSurface) await this.#openTextOnly(resolved?.selectId, signal);
    await aside;
  }

  /** The canvas half for an image. Resolves when the picture is open, rejects when it cannot be. */
  async #openImageObject(host: HTMLElement, object: AObject, resolved: ResolvedTarget | undefined, signal: AbortSignal): Promise<void> {
    // Before the import: the script is a part of the wait. A failure needs no removal, for its notice takes
    // the place of everything in the host.
    host.innerHTML = `<p class="loading" role="status">Loading…</p>`;
    const { mountReader } = await import("./reader.js"); // LAZY: OSD weight deferred
    if (signal.aborted) return;
    const reading = this.#reading;
    const surface = (this.#surface = mountReader(host, {
      object,
      // Read AFTER the import: the legend can change the Reading while the script is on its way.
      annotations: reading?.notes() ?? [],
      offline: this.offline,
      signal,
      // The reader surface owns the note card: reader.ts mounts it into `.reader-note` (handed over as
      // noteCardHost) and drives it from overlay selection AND openNote. The element's overlay hook is
      // only the INDEX half (V70's other direction): a mark clicked on the canvas highlights its row.
      onSelect: (id) => this.#select(id),
      // V56 canvas half, Phase 7: the reading layer's colour map feeds the mount's style channel —
      // the STYLE numbers come from render-core's readingMarkerStyle inside reader.ts (the
      // reading-marks post-pass this replaces drew the same numbers in a second pass). The map is
      // the layer's, re-bound to this object by setObject above — never the previous object's.
      markColourOf: (id) => reading?.colourOf(id),
      // The surface's own note card lives in the reader's note ROW (below the canvas — ADR-0019's
      // layout row); fall back to the surface host only if the row is somehow absent.
      noteCardHost: this.#root.querySelector<HTMLElement>(".reader-note") ?? host,
      onPicture: (arrived) => {
        const wait = host.querySelector(".loading");
        if (arrived) wait?.remove();
        // The canvas stays: a part can still arrive, at another zoom.
        else if (wait) { wait.classList.add("notice"); wait.textContent = MEDIA_FAILURE; }
      },
    }));
    // ARRIVING AT A CITED NOTE MUST OPEN IT, not merely frame it: `openNote` is select + fit + the
    // surface's own card. `setSelected` on its own is a programmatic state set that does not re-enter
    // onSelect, and it once landed every cited note with an empty card. A row clicked while the script
    // was on its way comes through the same line, and it is newer than the address, so it wins the camera.
    const cited = resolved?.selectId ?? null;
    // Through #openNote: the open card takes room from the list, so the list brings the row back into view.
    if (this.#selected !== null) this.#openNote(this.#selected);
    if (this.#selected === cited) this.#applyFragment(surface, resolved);
    await surface.opened;
  }

  /** No canvas and no player: the notes can still be read. */
  async #openTextOnly(cited: string | undefined, signal: AbortSignal): Promise<void> {
    try {
      const { createNoteCard } = await import("./note-card.js");
      const row = this.#root.querySelector<HTMLElement>(".reader-note");
      if (signal.aborted || !row) return;
      this.#textOnly = createNoteCard(row, this.#resources());
      const wanted = this.#selected ?? cited;
      if (wanted) this.#openNote(wanted);
    } catch (e) {
      if (signal.aborted) return;
      console.error("archie-viewer: couldn't show the note —", e);
      this.#select(null); // nothing opened, so no row may look open
    }
  }

  #showMediaFailure(host: HTMLElement, object: AObject, reason: unknown): void {
    console.error(`archie-viewer: couldn't show "${object.label}" —`, reason);
    host.innerHTML = `<p class="notice">${MEDIA_FAILURE}</p>`;
  }

  /** The reading pane, or a notice in its place. Every caller lets this promise go, so a script part that did
   *  not arrive would otherwise be an empty pane and an unhandled rejection on the host page. */
  async #mountAside(exhibit: PortableExhibit, object: AObject, section?: number): Promise<void> {
    const signal = this.#navigation.signal;
    try {
      await this.#fillAside(exhibit, object, section);
    } catch (e) {
      if (signal.aborted) return;
      console.error("archie-viewer: couldn't show the notes —", e);
      const aside = this.#root.querySelector(".reader-aside");
      if (aside) aside.innerHTML = `<p class="notice" role="status">The notes couldn’t load.</p>`;
    }
  }

  /**
   * Mount the reading pane: the NARRATIVE spine when a section index is in play (V88), otherwise the
   * reader chrome — note list (V70), object nav (V30) and the reading legend (V56). Both modules are
   * dynamic imports, so neither is in the entry's static closure; the narrative one is fetched ONLY
   * for an exhibit that actually has sections.
   */
  async #fillAside(
    exhibit: PortableExhibit,
    object: AObject,
    section?: number,
  ): Promise<void> {
    const signal = this.#navigation.signal;
    const seq = ++this.#asideSeq;
    const aside = this.#root.querySelector<HTMLElement>(".reader-aside");
    const host = this.#root.querySelector<HTMLElement>(".reader-surface");
    if (!aside || !host) return;

    if (section !== undefined && (exhibit.sections?.length ?? 0) > 0) {
      const { mountNarrative } = await import("./narrative.js"); // LAZY, and only for a real spine
      if (signal.aborted || seq !== this.#asideSeq) return;
      this.#narrative = mountNarrative(aside, {
        resources: this.#resources(),
        exhibit,
        index: section,
        onactivate: (i) => void this.#openNarrativeSection(exhibit, i),
        onindex: () => { this.#leaveReader({ kind: "exhibit", exhibit }); },
      });
      this.#returnFocus();
      return;
    }

    const { mountReaderChrome } = await import("./reader-chrome.js");
    if (signal.aborted || seq !== this.#asideSeq) return;
    // The list, the legend and the canvas all read the SAME projection (the reading layer) — the
    // index can never disagree with the canvas. The layer is re-bound to this object by #openObject's
    // setObject BEFORE the surface mounts, so the colour map is never stale (V56).
    const notes = (): W3CAnnotation[] => this.#reading?.notes() ?? [];
    this.#chrome = mountReaderChrome(aside, this.#root.querySelector<HTMLElement>(".reader-dock") ?? host, {
      exhibit,
      object,
      annotations: notes(),
      activeReading: this.#reading?.readingId() ?? null,
      onselect: (id) => {
        // A row is a door to the note AND to its place on the surface. #openNote is the ONE door —
        // the mounted surface owns its half (the reader selects + fits + shows its own card; the AV
        // player seeks to the cue + shows its own) and reports whether the note actually opened.
        // The row only takes the CURRENT styling when something did — the S1 dead-row rule: an
        // uncued whole-recording row must not look current while showing the previous row's body,
        // and a row on an AV object was exactly that before openNote existed.
        // Before a surface is there the row does take it: the note opens when the surface lands.
        this.#openNote(id);
      },
      onreading: (id) => this.#setReading(id),
      onstep: (objectId) => {
        const next = exhibit.objects.find((o) => o.id === objectId);
        if (next) void this.#openObject(exhibit, next);
      },
      // A search hit (Archie-1820). On the open object it is only a move to the note. On ANOTHER one it
      // reuses the cite-ladder landing wholesale rather than inventing a second way to arrive: a `selectId`
      // on a resolved object target is what every cited note opens by (select + fit + the surface's own
      // card), so a hit lands on the note's own region, card open — not on the object's top.
      // Archie-9eeb's second half, for free, because target-resolve.ts is the embed's ONE address
      // resolver and this adds no other.
      onfind: (_objectId, noteId) => {
        const found = resolveExhibitTarget(exhibit, { view: "exhibit", slug: exhibit.slug, noteId });
        if (!this.#findHere(object, found)) this.#applyResolved(exhibit, found);
      },
      onoverview: () => { this.#leaveReader({ kind: "exhibit", exhibit }); },
    });
    if (this.#selected !== null) this.#chrome.setSelected(this.#selected);
    this.#returnFocus();
  }

  /** Go to a found note that is on the open object, with the surface as it is. False = it has to be opened:
   *  it is on another object, or in another Reading of a recording, whose player is made for one Reading. */
  #findHere(object: AObject, found: ResolvedTarget): boolean {
    if (found.objectId !== object.id || !found.selectId) return false;
    if (found.readingId !== undefined && found.readingId !== this.#reading?.readingId()) {
      if (object.mediaType === "sound" || object.mediaType === "video") return false;
      this.#reading?.setReading(found.readingId);
    }
    this.#openNote(found.selectId);
    return true;
  }

  /** A step or a Reading builds its own control again, and the browser then drops the keyboard to the page. */
  #holdFocus(): void {
    if (this.#view.kind !== "reader") return;
    const focused = this.#root.activeElement;
    const key = REBUILT.find((name) => focused?.hasAttribute(name));
    if (key) this.#held = `[${key}="${CSS.escape(focused!.getAttribute(key)!)}"]`;
  }

  #returnFocus(): void {
    const held = this.#held;
    this.#held = null;
    const active = (this.getRootNode() as Document | ShadowRoot).activeElement;
    if (!held || (active && active !== document.body)) return; // the visitor went elsewhere meanwhile
    const control = this.#root.querySelector<HTMLButtonElement>(held);
    // At the last one, Next is disabled: the way back is beside it.
    const next = control?.disabled ? control.parentElement!.querySelector<HTMLElement>("button:enabled") : control;
    next?.focus({ preventScroll: true });
  }

  /** Switch the visible Reading layer without tearing down the canvas (the legend is a radio). The
   *  layer repaints the canvas AND rebuilds the list + legend in ONE call (its onRepaint/onRebuild
   *  hooks). */
  #setReading(id: string | null): void {
    if (this.#view.kind !== "reader") return;
    const view = this.#view;
    this.#reading?.setReading(id);
    if (this.#avSurface) void this.#openObject(view.exhibit, view.object, undefined, view.section);
  }

  /** The ONE door to a note from the chrome list: whichever surface is mounted opens it. Each
   *  surface owns its card + its medium's travel (the reader selects + fits + shows; the AV player
   *  seeks to the cue + shows) and reports whether the note actually opened — the row is styled
   *  only when something did (the S1 rule). With no surface yet, #selected keeps the request. */
  #openNote(id: string): void {
    const s = this.#avSurface ?? this.#surface;
    if (s && !s.openNote(id)) return;
    this.#textOnly?.showNote(this.#reading?.notes() ?? [], id);
    this.#select(id);
  }

  #select(id: string | null): void {
    this.#selected = id;
    this.#chrome?.setSelected(id);
  }

  /**
   * Activate one section of the narrative spine (ADR-0005): open its object and fit its `start`
   * camera. When the section stays on the SAME object the canvas is kept and only the camera and the
   * pane move — remounting OSD per paragraph would throw away the reader's place in the image.
   */
  async #openNarrativeSection(exhibit: PortableExhibit, index: number): Promise<void> {
    const sections = exhibit.sections ?? [];
    const s = sections[index];
    if (!s) return;
    const object = exhibit.objects.find((o) => o.id === s.objectId);
    const v = this.#view;
    // The same-object camera fast path only applies to OSD image readers. AV section changes must
    // remount the native player so its new `t=` start reaches mountAvPlayer as initialSeek; otherwise
    // moving between two sections of one recording leaves the old playhead in place.
    const isAv = object?.mediaType === "sound" || object?.mediaType === "video";
    if (object && !isAv && v.kind === "reader" && v.object.id === object.id && this.#surface && !this.#surface.failed) {
      this.#view = { kind: "reader", exhibit, object, section: index };
      if (s.start) this.#surface.fitRegion(withXywhHead(s.start));
      this.#holdFocus();
      this.#narrative?.destroy();
      this.#narrative = null;
      await this.#mountAside(exhibit, object, index);
      return;
    }
    if (!object) {
      // The spine points at an object that is no longer in the exhibit: show the section list against
      // the grid rather than a blank canvas (NarrativeReader's `missing-obj` degrade, simplified).
      this.#leaveReader({ kind: "exhibit", exhibit, error: "This section points to an item that's no longer in the exhibit." });
      return;
    }
    const fragment = sectionFragmentOf(s.start);
    const resolved: ResolvedTarget = fragment
      ? { kind: "object", objectId: object.id, fragment }
      : { kind: "object", objectId: object.id };
    await this.#openObject(exhibit, object, resolved, index);
  }

  // --- AV READER: lazy-import the native-media player only when a sound/video object opens ----------
  // The plain-DOM analogue of #openObject's OSD path: mount a native <audio>/<video> + a cue band that
  // seeks-and-shows-notes (reusing the same note-card pipeline). A resolved `t=` fragment becomes the
  // initialSeek (seek-paused on loadedmetadata, section-142); a resolved note `selectId` becomes the
  // initialSelect (Archie-a9f4) — a TIMED-note cite lands seek-paused at its cue, highlighted, with its
  // note card open (the player resolves the cue from the note's own t= selector). Offline-blocked /
  // load errors render the same notice idiom as the image path; the AV surface tears down with
  // #teardownSurface.
  async #openAvObject(
    host: HTMLElement,
    _exhibit: PortableExhibit,
    object: AObject,
    resolved: ResolvedTarget | undefined,
    signal: AbortSignal,
  ): Promise<void> {
    const { mountAvPlayer, OfflineAvBlockedError } = await import("./av-player.js"); // LAZY: AV weight deferred
    if (signal.aborted) return;
    const annotations = this.#reading?.notes() ?? _exhibit.annotationsByObject?.[object.id] ?? [];
    // The resolved cite-ladder fragment carries a `t=` offset for an AV landing → seek-paused on load.
    const initialSeek = resolved?.fragment?.kind === "t" ? resolved.fragment.value : undefined;
    const initialSelect = this.#selected ?? resolved?.selectId;
    try {
      this.#avSurface = mountAvPlayer(host, {
        object,
        annotations,
        // A row clicked while the script was on its way is newer than the address.
        ...(initialSeek && !this.#selected ? { initialSeek } : {}),
        ...(initialSelect ? { initialSelect } : {}),
        offline: this.offline,
      });
    } catch (e) {
      if (!(e instanceof OfflineAvBlockedError)) throw e; // the caller shows and logs it
      host.innerHTML = `<p class="notice">${escapeHtml(e.message)}</p>`;
    }
  }

  /**
   * Apply a resolved cite-ladder fragment to the surface; before its picture is there, reader.ts keeps it.
   *
   * A spatial `xywh` fragment (a Section's camera target / an explicit `?xywh` cite) → `fitRegion`
   * (Archie-69a7), the raw-region path through the SAME applyFitBounds oracle. A cited note is opened
   * by the caller first, so with both present the explicit fragment wins the camera (mirrors the resolver's explicit-wins rule). An off-image region
   * degrades safely inside the shared oracle (fitbounds.ts — an unparseable value no-ops;
   * clampToContentBounds guards the fit where content size is known).
   *
   * A `t=` fragment has no application on this SPATIAL surface (fitRegion no-ops it, the editor's
   * contract) — a resolved AV landing never reaches here: #openAvObject routes it to the native player,
   * which seeks-paused on loadedmetadata (Section-142).
   */
  #applyFragment(surface: EmbedReader, resolved: ResolvedTarget | undefined): void {
    if (resolved?.fragment?.kind === "xywh") {
      // The resolver hands the VALUE with the `xywh=` head stripped (route/`Section.start` parsing);
      // fitRegion's parser needs the prefixed FragmentSelector form — add it when absent (mirrors
      // apps/viewer Reader.svelte focusRegion). A `percent:` value parses to null → a safe no-op, so
      // an unsupported region never breaks the landing (the selectId fit above still frames the note).
      surface.fitRegion(withXywhHead(resolved.fragment.value));
    }
  }

  #teardownSurface(): void {
    ++this.#asideSeq;
    releaseMedia(this.#root);
    this.#chrome?.destroy();
    this.#chrome = null;
    this.#narrative?.destroy();
    this.#narrative = null;
    // The surfaces own their note cards (Phase 7 openNote contract): reader.ts wraps destroy to
    // drop its card, and the AV player's destroy drops its own. The READING LAYER survives teardown
    // deliberately — teardown runs on EVERY object change (#openObject) and a reading persists
    // across objects within one exhibit (reading-layer.ts asserts the rule); #openExhibit — the
    // exhibit boundary — drops it.
    this.#surface?.destroy();
    this.#surface = null;
    this.#avSurface?.destroy();
    this.#avSurface = null;
    this.#textOnly?.destroy();
    this.#textOnly = null;
    this.#selected = null;
  }

  // --- REVERSE interop: a IIIF Content State for the CURRENTLY-open object (ADR-0022 codec) -----------
  /**
   * Encode the currently-open object as a IIIF Content State (base64url) — the inverse of the
   * `iiif-content` attribute, so a host can hand the embed's current location BACK to the IIIF ecosystem
   * (share/embed-elsewhere). Returns null when no object is open OR the object has no Canvas IRI (a
   * loose/un-published object isn't IIIF-addressable). Only the reader view is addressable; the gallery /
   * exhibit-grid views have no single Canvas to reference. Donor codec: render-core deeplink.ts
   * encodeContentState (a SpecificResource Annotation w/ motivation:highlighting).
   */
  currentContentState(): string | null {
    const v = this.#view;
    if (v.kind !== "reader") return null;
    const canvasId = v.exhibit.canvasIdByObject?.[v.object.id];
    if (!canvasId) return null;
    // A whole-object reference: a PointSelector-less SpecificResource. We carry no live region here
    // (the read-only surface exposes no current-viewport read-back), so the Content State frames the
    // whole Canvas — the strongest claim we can make truthfully without faking a selector.
    return encodeContentState(canvasId, canvasId, { type: "FragmentSelector" });
  }

  // --- RENDER: plain DOM into the shadow root (donor markup, no Svelte) -------------------------
  #setView(view: View): void {
    if (view.kind !== "reader") this.#held = null;
    this.#view = view;
    this.#render();
  }

  #render(): void {
    const v = this.#view;
    // The SHARED token layer first, component rules after — `var(--…)` below resolves against the same
    // custom properties the shell defines, out of the same file (tokens.ts). A host page's own styles
    // cannot reach in (shadow DOM), so the embed must carry the vocabulary itself.
    const style = `<style>${TOKENS_CSS}${TEMPLATE_STYLES}</style>`;
    if (v.kind === "empty") { this.#renderEmpty(style, v.error, v.unavailable); return; }
    if (v.kind === "loading") { this.#root.innerHTML = `${style}<div class="wrap"><p class="notice">Opening…</p></div>`; return; }
    if (v.kind === "gallery") { this.#renderGallery(style, v.cold); return; }
    if (v.kind === "exhibit") { this.#renderExhibit(style, v.exhibit, v.error); return; }
    if (v.kind === "reader") { this.#renderReader(style, v.exhibit, v.object); return; }
  }

  #renderEmpty(style: string, error?: string, unavailable?: boolean): void {
    if (unavailable) {
      this.#root.innerHTML = `${style}<div class="wrap empty"><p class="err" role="alert">${escapeHtml(error ?? "")}</p></div>`;
      return;
    }
    this.#root.innerHTML = `${style}
      <div class="wrap empty">
        <div class="frame">
          <h1>Open a library</h1>
          <p>Drop a library file here, or choose one. Library files end in <code>.archie.zip</code>.</p>
          <button type="button" data-act="pick">Open a library…</button>
          ${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
          <input type="file" accept=".zip" hidden />
        </div>
      </div>`;
    const fileInput = this.#root.querySelector<HTMLInputElement>('input[type="file"]')!;
    this.#root.querySelector<HTMLButtonElement>('[data-act="pick"]')!.addEventListener("click", () => fileInput.click());
    fileInput.addEventListener("change", () => {
      const f = fileInput.files?.[0];
      if (f) { void this.openFile(f); fileInput.value = ""; }
    });
    this.#wireDrop();
  }

  /** Drop anywhere on the element opens the dropped file (the EmptyHall drag-drop gesture). */
  #wireDrop(): void {
    const wrap = this.#root.querySelector<HTMLElement>(".wrap")!;
    wrap.addEventListener("dragover", (e) => { e.preventDefault(); });
    wrap.addEventListener("drop", (e) => {
      e.preventDefault();
      const f = (e as DragEvent).dataTransfer?.files?.[0];
      if (f) void this.openFile(f);
    });
  }

  #renderGallery(style: string, cold?: boolean): void {
    const gallery: ExhibitsJson | undefined = this.#library?.gallery;
    const sorted = gallery ? [...gallery.exhibits].sort((a, b) => a.order - b.order) : [];
    // The UNLISTED lever (Archie-77b2), honored in the embed's own gallery listing (Archie-f735): default
    // hides a card the producer marked `unlisted` — the same filter apps/viewer's gallery-view.ts
    // `listedExhibits` applies to the public hall. `show-unlisted` is an explicit host opt-in to include
    // them (e.g. an internal/staging embed). Direct exhibit opening (#openExhibit, reached via a gallery
    // click OR a target/iiif-content address) never consults this flag — only the listing filters.
    const cards = this.showUnlisted ? sorted : sorted.filter((c) => !c.unlisted);
    const title = gallery?.library.title ?? "Gallery";
    this.#root.innerHTML = `${style}
      <div class="wrap">
        <header class="intro"><h1>${escapeHtml(title)}</h1>
          ${cold ? `<p class="cold">That link points deeper than this library reaches — here's the whole gallery.</p>` : ""}
          ${creditHtml(gallery?.library)}
        </header>
        <ul class="grid">
          ${cards.map((c) => `
            <li><button type="button" data-slug="${escapeAttr(c.slug)}">
              ${c.cover && this.#resources().allows(c.cover) ? `<img class="cover" src="${escapeAttr(c.cover)}" alt="" loading="lazy" data-fallback="${escapeAttr(c.title)}" />` : `<span class="cover">${escapeHtml(c.title)}</span>`}
              <span class="caption"><span class="title">${escapeHtml(c.title)}</span>${c.description ? `<span class="desc">${escapeHtml(c.description)}</span>` : ""}</span>
            </button></li>`).join("")}
        </ul>
      </div>`;
    for (const btn of this.#root.querySelectorAll<HTMLButtonElement>("[data-slug]")) {
      btn.addEventListener("click", () => void this.#openExhibit(btn.dataset["slug"]!));
    }
    this.#wireCoverFallbacks();
  }

  /** A 404'd cover/thumb steps down its CANDIDATE CHAIN (thumbnail-mitigations gap 2: `data-srcs`
   *  carries the remaining derived URLs — level-0 static full, possibly the raw source) before
   *  degrading to the SAME label-text cover the no-thumbnail path renders — never a raw broken-image
   *  icon (apps/viewer Gallery.svelte / MediaThumbnail parity). The fallback text rides
   *  `data-fallback` because these cards are built as an innerHTML string. */
  #wireCoverFallbacks(): void {
    for (const img of this.#root.querySelectorAll<HTMLImageElement>("img.cover[data-fallback]")) {
      img.addEventListener("error", () => {
        if (!img.isConnected) return;
        const rest = (img.dataset["srcs"] ? (JSON.parse(img.dataset["srcs"]) as string[]) : [])
          .filter((url) => this.#resources().allows(url));
        const next = rest.shift();
        if (next) {
          if (rest.length) img.dataset["srcs"] = JSON.stringify(rest);
          else delete img.dataset["srcs"];
          img.src = next;
          return;
        }
        const span = document.createElement("span");
        span.className = "cover";
        span.textContent = img.dataset["fallback"] ?? "";
        img.replaceWith(span);
      });
    }
  }

  #renderExhibit(style: string, exhibit: PortableExhibit, error?: string): void {
    const objects = exhibit.objects ?? [];
    const countOf = (id: string): number => (exhibit.annotationsByObject?.[id] ?? []).length;
    // V88 entry: an exhibit with a spine offers the authored READ beside the grid of its items. The
    // button is the only eager trace of the narrative — the module itself is fetched on the click.
    const sections = exhibit.sections ?? [];
    this.#root.innerHTML = `${style}
      <div class="wrap">
        <div class="topbar"><button type="button" data-act="back">← Gallery</button>${
          sections.length > 0 ? `<button type="button" data-act="narrative">Read the narrative · ${sections.length} ${sections.length === 1 ? "section" : "sections"}</button>` : ""
        }</div>
        <header class="intro"><h1>${escapeHtml(exhibit.title)}</h1>${creditHtml(exhibit)}</header>
        ${error ? `<p class="err">${escapeHtml(error)}</p>` : ""}
        ${partialHtml(exhibit)}
        <ul class="grid">
          ${objects.map((o) => `
            <li><button type="button" data-obj="${escapeAttr(o.id)}">
              ${objectCoverHtml(o, this.#resources())}
              <span class="caption"><span class="title">${escapeHtml(o.label)}</span><span class="count">${countOf(o.id)} ${countOf(o.id) === 1 ? "note" : "notes"}</span></span>
            </button></li>`).join("")}
        </ul>
      </div>`;
    this.#root.querySelector<HTMLButtonElement>('[data-act="back"]')!.addEventListener("click", () => this.#leaveReader({ kind: "gallery" }));
    this.#root.querySelector<HTMLButtonElement>('[data-act="narrative"]')
      ?.addEventListener("click", () => void this.#openNarrativeSection(exhibit, 0));
    this.#wireCoverFallbacks();
    for (const btn of this.#root.querySelectorAll<HTMLButtonElement>("[data-obj]")) {
      btn.addEventListener("click", () => {
        const obj = objects.find((o) => o.id === btn.dataset["obj"]);
        if (obj) void this.#openObject(exhibit, obj);
      });
    }
  }

  #renderReader(style: string, exhibit: PortableExhibit, object: AObject): void {
    this.#root.innerHTML = `${style}
      <div class="wrap">
        <div class="topbar">
          <button type="button" data-act="back">← ${escapeHtml(exhibit.title)}</button>
          <span class="title">${escapeHtml(object.label)}</span>
          ${/* the OBJECT's own credit — no display-time inheritance, matching ExhibitView.svelte's Q5 rule */ ""}
          ${creditHtml(object)}
        </div>
        ${partialHtml(exhibit)}
        ${/* The canvas and the reading pane. The pane is filled by the LAZY chrome/narrative modules
             (#mountAside) — it stays empty, at its reserved width, if they never load, so a failed
             lazy import costs the pane, never the image. */ ""}
        <div class="reader">
          <div class="reader-stage">
            <div class="reader-dock"></div>
            <div class="reader-surface"></div>
            <div class="reader-note"></div>
          </div>
          <div class="reader-aside"></div>
        </div>
      </div>`;
    this.#root.querySelector<HTMLButtonElement>('[data-act="back"]')!.addEventListener("click", () => {
      this.#leaveReader({ kind: "exhibit", exhibit });
    });
  }
}

/**
 * The object-card cover cell (apps/viewer MediaThumbnail.svelte parity). An IMAGE-kind object gets a
 * real picture: the shared render-core CANDIDATE CHAIN (`thumbnailCandidates`, thumbnail-mitigations
 * gap 2) — baked `thumbnail` first, then the derived forms (a bare IIIF service base is not itself an
 * `<img src>`; a level-0 host 404s the sized derive, so the remaining candidates ride `data-srcs` for
 * #wireCoverFallbacks to step through on error; remote-IIIF / external-raster objects have NO baked
 * thumbnail by design, see model.ts AObject.thumbnail). AV and map objects get a lightweight
 * glyph+kind cue instead of a fake picture. Kind discriminator matches MediaThumbnail / the model:
 * only an `xyz` tileSource is a MAP — a `dzi` descriptor is a tiled IMAGE. `data-fallback` carries
 * the label the final onerror degrade renders (#wireCoverFallbacks).
 */
function objectCoverHtml(o: AObject, resources: ResourcePolicy): string {
  const kind = o.tileSource?.kind === "xyz" ? "map" : (o.mediaType ?? "image");
  if (kind === "image") {
    const [first, ...rest] = thumbnailCandidates(o, 480).filter((url) => resources.allows(url));
    if (!first) return `<span class="cover">${escapeHtml(o.label)}</span>`;
    const srcsAttr = rest.length ? ` data-srcs="${escapeAttr(JSON.stringify(rest))}"` : "";
    return `<img class="cover" src="${escapeAttr(first!)}"${srcsAttr} alt="" loading="lazy" data-fallback="${escapeAttr(o.label)}" />`;
  }
  const glyph = kind === "video" ? "▶" : kind === "sound" ? "♪" : "⌖";
  const word = kind === "video" ? "Video" : kind === "sound" ? "Audio" : "Map";
  return `<span class="cover"><span class="glyph" aria-hidden="true">${glyph}</span><span class="kind">${word}</span></span>`;
}

/**
 * The credit line + ⓘ disclosure for one view-level's rights (V105, Archie-b681).
 *
 * WHY THIS IS NOT OPTIONAL. `<archie-viewer>` showed NO attribution, licence or metadata at any
 * level, against published manifests that DO carry `requiredStatement` — which IIIF makes a
 * MUST-display and which the shell renders on the same bytes. An embed that strips a required
 * statement is legal exposure, not a missing feature.
 *
 * ALREADY-RESOLVED VALUES ONLY. The opt-in cascade (library → exhibit → object) collapses at publish
 * time, so every level's `RightsFields` arrives complete: the gallery's on `ExhibitsJson.library`,
 * the exhibit's spread onto `PortableExhibit` by `rightsFromIIIF`, the object's on `AObject` (which
 * extends `RightsFields`). Re-running inheritance here would let the embed and the shell disagree
 * about what a work is credited to — see ExhibitView.svelte's Q5 note.
 *
 * The credit VALUE is always in the light DOM, never behind the disclosure — a MUST-display behind a
 * click is not displayed. The licence and the Dublin Core rows (Archie-c6bf, via the same
 * `metadataRows` projection the shell's panel uses) ride the disclosure, as they do in the shell.
 */
function creditHtml(rights: RightsFields | undefined): string {
  const value = rights?.requiredStatement?.value ?? "";
  const label = rights?.requiredStatement?.label || "Attribution";
  const licence = licenseLabel(rights?.rights);
  const rows = metadataRows(rights);
  if (!value && !licence && rows.length === 0) return "";
  const licenceHtml = rights?.rights
    ? `<a href="${escapeAttr(rights.rights)}" target="_blank" rel="noopener noreferrer">${escapeHtml(licence!)}</a>`
    : escapeHtml(licence ?? "");
  return `<div class="credit">
      ${value ? `<span class="line">${escapeHtml(value)}</span>` : ""}
      <details><summary title="About &amp; rights" aria-label="About &amp; rights">ⓘ</summary>
        <div class="panel">
          ${value ? `<p><span class="k">${escapeHtml(label)}</span><span class="v">${escapeHtml(value)}</span></p>` : ""}
          ${licence ? `<p><span class="k">License</span><span class="v">${licenceHtml}</span></p>` : ""}
          ${rows.map((r) => `<p><span class="k">${escapeHtml(r.label)}</span>${r.values.map((v) => `<span class="v">${escapeHtml(v.text)}</span>`).join("")}</p>`).join("")}
        </div>
      </details>
    </div>`;
}

function escapeAttr(s: string): string {
  return escapeHtml(s).replace(/'/g, "&#39;");
}

/** Register the element. Idempotent — calling twice (double bundle include) is a no-op, not a throw. */
export function defineArchieViewer(tag = "archie-viewer"): void {
  if (typeof customElements === "undefined") return;
  if (!customElements.get(tag)) customElements.define(tag, ArchieViewerElement);
}
