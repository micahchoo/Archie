// The deep-zoom READER (ADR-0019) — LAZY-imported when an object is opened, so the gallery/grid path
// never pulls OpenSeadragon into the initial render. Built on `createReadOnlyMount` (render-mount):
// OSD kept, NO Annotorious / pixi (the DOM-SVG overlay), NO unsafe-eval (ADR-0019 keystone).
//
// This module is the ONLY place that imports @render/mount, so the element can `await import("./reader.js")`
// to defer the OSD weight. The element passes the chosen object + its head notes + the offline flag.
//
// Phase 7: this surface OWNS the note card (the image half of the openNote contract — the AV player
// owns the other half), and it passes a per-annotation STYLE RESOLVER through the mount's new style
// channel (render-mount read-overlay styleFor). The
// style resolver is derived HERE from the caller's reading colours (reading-layer colourOf) +
// BASE_MARK_COLOUR + render-core's readingMarkerStyle, the ONE source of the 0.18/0.95/2 numbers.

import { ResourcePolicy } from "@render/reader/resource-policy";
import { createReadOnlyMount, type ReadSurface } from "@render/mount/read";
import { readingMarkerStyle, emphasisOf } from "@render/core";
import type { AnnotationLike, W3CAnnotation } from "@render/core";
import { isRemoteSource, OfflineRemoteBlockedError, type OpenObjectOptions } from "./reader-guards.js";
import { BASE_MARK_COLOUR } from "./reader-chrome.js";
import { createNoteCard } from "./note-card.js";

/**
 * The surface the EMBED holds: the read-only mount contract plus the reader's two additions —
 * `showAnnotations`, the ONE path that replaces the drawn set (the mount's style channel recolours
 * every mark at draw time, so a legend switch can never forget the colour pass), and `openNote`,
 * the image half of the openNote contract (select + fit + show the note's body in the surface's
 * own card). The AV player exposes the same `openNote(id): boolean` shape.
 */
export interface EmbedReaderSurface extends ReadSurface {
  showAnnotations(annotations: W3CAnnotation[]): void;
  openNote(id: string): boolean;
}

/**
 * The same reader, handed over BEFORE its picture is there. The note card needs no picture, so
 * `openNote` shows the text at once. What only the picture can do (the ring, the camera) is kept, and
 * the last request is carried out when the picture opens.
 */
export interface EmbedReader extends Pick<EmbedReaderSurface, "showAnnotations" | "openNote" | "fitRegion" | "destroy"> {
  /** Settles with the picture. A rejection leaves the note card in use: the text outlives the picture. */
  opened: Promise<ReadSurface>;
  /** True after `opened` rejected. */
  readonly failed: boolean;
}

// Re-exported so this module stays the one-stop reader surface for its own importers (reader.test.ts,
// the lazy `import("./reader.js")` site). The DEFINITIONS live in reader-guards.ts precisely so the
// EAGER graph — index.ts's barrel, element.ts's `instanceof` — can reach them without pulling OSD in.
// Import them from ./reader-guards.js there, never from here; see that module's header.
export { isRemoteSource, OfflineRemoteBlockedError, type OpenObjectOptions };

/**
 * Start the read-only deep-zoom surface for ONE object in `container`, and return its handle now.
 * Offline + a remote source → `opened` rejects with OfflineRemoteBlockedError and OSD is never
 * constructed (no network touch).
 */
export function mountReader(container: HTMLElement, opts: OpenObjectOptions): EmbedReader {
  // The surface OWNS the note card (Phase 7 — the openNote contract; the element no longer does).
  // Mounts into the element's `.reader-note` row (handed over as noteCardHost), defaulting to the
  // mount container for programmatic hosts; the sheet layer rides the shadow root (createNoteCard).
  const card = createNoteCard(opts.noteCardHost ?? container, new ResourcePolicy(opts.offline));
  // The card resolves ids against the CURRENT projection — re-armed on every showAnnotations, so a
  // legend switch (the reading layer's setReading → showAnnotations) re-targets the card too.
  let current: W3CAnnotation[] = opts.annotations;
  let surface: ReadSurface | undefined;
  let failed = false;
  let destroyed = false;
  // Asked for before the picture was there: which note is ringed, and the LAST camera move. Donor:
  // render-svelte Canvas.svelte's "mount-gap catch-up" for `selected` and `focus`.
  let selected: string | null = null;
  let camera: ((s: ReadSurface) => void) | undefined;
  const move = (to: (s: ReadSurface) => void): void => {
    if (surface) to(surface);
    else camera = to;
  };

  const start = async (): Promise<ReadSurface> => {
    if (opts.offline && isRemoteSource(opts.object)) throw new OfflineRemoteBlockedError();
    const mounted = await createReadOnlyMount(container, {
      source: opts.object.source,
      ...(opts.signal ? { signal: opts.signal } : {}),
      ...(opts.object.tileSource ? { tileSource: opts.object.tileSource } : {}),
      // V56 canvas half, Phase 7: the mount's per-annotation style channel. Every drawn mark is
      // styled AT DRAW TIME by this resolver — reading colours from the caller (the element's
      // reading layer), base colour fallback, numbers from render-core's readingMarkerStyle.
      styleFor: (id, ann) => readingMarkerStyle(opts.markColourOf?.(id) ?? BASE_MARK_COLOUR, emphasisOf(ann)),
      // Archie-6f25: the locator mini-map, matching the full viewer (Reader.svelte passes `locator`
      // unconditionally too — read-mount mounts it auto-fading, so it stays quiet on small images).
      locator: true,
      ...(opts.onPicture ? { onPicture: opts.onPicture } : {}),
      // Overlay selection — a region shape or the whole-object frame, by click or key. The CARD is
      // driven here (this surface owns it — see above); the element's onSelect hook only highlights
      // the index row (V70's other direction). Null = a tap beside every mark: the card closes.
      onSelect: (id) => {
        if (id === null) card.hide();
        else card.showNote(current, id);
        opts.onSelect?.(id);
      },
    });
    if (destroyed) {
      mounted.destroy();
      throw new DOMException("Reader closed", "AbortError");
    }
    surface = mounted;
    // `current`, not `opts.annotations`: a Reading can be chosen while the picture is on its way.
    mounted.setAnnotations(current);
    if (selected !== null) mounted.setSelected(selected);
    camera?.(mounted);
    return mounted;
  };

  return {
    opened: start().catch((e: unknown) => {
      failed = true;
      throw e;
    }),
    get failed() { return failed; },
    // ONE path sets the drawn set: the first load above and every legend switch give the mount a
    // list, and the mount's style channel makes recolouring intrinsic to redrawing.
    showAnnotations(annotations): void {
      current = annotations;
      surface?.setAnnotations(annotations);
    },
    // The image half of the openNote contract: select (visual state) + fit (camera) + show the body
    // (the surface's own card) — the ADR-0006 nav pair the element used to call by hand, plus the
    // card it used to own. False = no such note on this object (nothing opened — the caller keeps the
    // row un-styled, the S1 rule the AV path already enforced).
    openNote(id): boolean {
      if (!current.some((a) => String((a as AnnotationLike).id ?? "") === id)) return false;
      selected = id;
      surface?.setSelected(id);
      move((s) => s.fitBounds(id));
      card.showNote(current, id);
      return true;
    },
    fitRegion(fragment): void {
      move((s) => s.fitRegion(fragment));
    },
    destroy(): void {
      destroyed = true;
      surface?.destroy();
      card.destroy();
    },
  };
}

/**
 * Mount the read-only deep-zoom surface for ONE object into `container`. Resolves once OSD opens, or
 * rejects and leaves nothing behind. The surface for a programmatic host (index.ts); the element
 * takes `mountReader`, so that a slow picture does not hold its text.
 */
export async function openObject(
  container: HTMLElement,
  opts: OpenObjectOptions,
): Promise<EmbedReaderSurface> {
  const { opened, showAnnotations, openNote, destroy } = mountReader(container, opts);
  try {
    return { ...(await opened), showAnnotations, openNote, destroy };
  } catch (e) {
    destroy();
    throw e;
  }
}
