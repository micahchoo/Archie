// The exhibit's reading state (ADR-0007/0016): what the readers and the readings row need.
// ExhibitView constructs one session per exhibit.
import { BASE_MARKER, hasNumber, noteLook, overlay, colourByAnnotationId, readingMarkerStyle, emphasisOf, readingIdOf, selectorOf, isWholeObjectFor, wholeObjectFlagOf, type Reading, type W3CAnnotation } from "@render/core";
import type { MarkerStyle } from "@render/svelte";
import { noteGroups } from "./note-list.js";

/** What the session reads off the published exhibit — a structural subset (ExhibitView passes the
 *  full PublishedExhibit; tests pass a minimal fixture). */
export interface ReadingSessionData {
  readings: Reading[];
  objects: readonly { id: string }[];
  annotationsByObject: Record<string, W3CAnnotation[]>;
  readingAnnotationsByObject: Record<string, Record<string, W3CAnnotation[]>>;
}

export interface ReadingSessionDeps {
  /** The live exhibit — re-read per render (starts null, fills on mount). */
  data: () => ReadingSessionData | null;
  /** The item that the visitor looks at. Null: none. */
  here?: () => string | null;
}

/** The Reading session one exhibit owns: the active layer + hide-all toggles, and the per-object projections the readers and legend consume. */
export interface ReadingSession {
  /** Null = General notes, with which every visit starts: no reading is preferred. But while nobody has chosen, an item
   *  whose notes are all of one reading shows that one: there is nothing to prefer it to. A new choice ends a comparison. */
  activeReading: string | null;
  /** Did the visitor, or the link, choose what is shown? */
  readonly isChosen: boolean;
  /** A second reading beside the active one, or null. */
  comparedReading: string | null;
  /** Both, in the order they were chosen. */
  readonly chosen: readonly string[];
  notesHidden: boolean;
  /** Hover-solo (the Reader list's hover → the mark lights up) — read INSIDE readingStyleOf so the
   *  template's `styleOf={readingStyleOf(...)}` expression depends on it and re-mints the closure
   *  identity on change (Canvas only re-applies styles when the prop identity changes). */
  hoverNote: string | null;
  /** Base notes are always visible (Q16); an active Reading overlays its notes on top of the base. */
  annotationsOf(objectId: string): W3CAnnotation[];
  /** How many notes an object has, with those of every Reading: a card that counts fewer hides that they are there. */
  noteCountOf(objectId: string): number;
  /** What to say of an item without a note in the choice, when another choice has some. Else null. */
  noneHere(objectId: string): string | null;
  /** Per-reading note count on a given object for NoteControls (id=null → base / General notes).
   *  The count is per-OBJECT — the current image — matching the legend's per-canvas overlay action.
   *  Reading-independent (it counts attachment, not what's active), so it's stable as you toggle
   *  readings and only re-mints when the object changes. */
  readingCountOf(objectId: string): (id: string | null) => number;
  /** Colour each marker by its Reading (ADR-0007): annotation-id → reading colour for an object. */
  readingColourById(objectId: string): Record<string, string>;
  /** Per-note marker style by annotation id — colours a marker by its Reading, weighted by emphasis,
   *  with the hover solo folded in. ONE style source shared with Studio (render-core
   *  readingMarkerStyle). */
  readingStyleOf(objectId: string): (id: string) => MarkerStyle | undefined;
  /** The single mark that frames the WHOLE object (first qualifying), or null (7e1f coverage
   *  border). A bare-IRI Object-level Note always frames; a region note frames via the ≥75%
   *  coverage heuristic or the authored region-override. */
  frameFor(objectId: string, w?: number, h?: number): { markId: string; colour: string } | null;
}

const noNotes: W3CAnnotation[] = [];

export function createReadingSession(deps: ReadingSessionDeps): ReadingSession {
  let picked = $state<string | null>(); // undefined: nobody has chosen
  const activeReading = $derived.by(() => {
    const id = picked === undefined && deps.here?.(), d = deps.data();
    if (!id || !d || d.annotationsByObject[id]?.length) return picked ?? null;
    const withNotes = d.readings.filter((r) => d.readingAnnotationsByObject[id]?.[r.id]?.length);
    return withNotes.length === 1 ? withNotes[0]!.id : null;
  });
  let comparedReading = $state<string | null>(null);
  const chosen = $derived([activeReading, comparedReading].filter((id) => id !== null));
  let notesHidden = $state(false); // NoteControls "Hide marks" — declutter the canvas to the bare basemap/image
  let hoverNote = $state<string | null>(null);

  function choose(id: string | null) {
    picked = id;
    comparedReading = null;
  }

  function annotationsOf(objectId: string): W3CAnnotation[] {
    const d = deps.data();
    if (!d) return noNotes;
    const base = d.annotationsByObject[objectId] ?? noNotes;
    return chosen.reduce((notes, id) => overlay(notes, d.readingAnnotationsByObject[objectId]?.[id]), base);
  }

  function noteCountOf(objectId: string): number {
    const d = deps.data();
    return new Set([d?.annotationsByObject[objectId] ?? noNotes, ...Object.values(d?.readingAnnotationsByObject[objectId] ?? {})].flat().map((a) => a.id)).size;
  }

  function noneHere(objectId: string): string | null {
    return noteCountOf(objectId) === 0 ? null : activeReading === null ? "No general notes on this item" : "No notes on this item in this reading";
  }

  function readingCountOf(objectId: string): (id: string | null) => number {
    const d = deps.data();
    const base = d?.annotationsByObject[objectId] ?? noNotes;
    const byR = d?.readingAnnotationsByObject[objectId] ?? {};
    return (id: string | null): number => (id === null ? base.length : (byR[id]?.length ?? 0));
  }

  function readingColourById(objectId: string): Record<string, string> {
    const d = deps.data();
    return d ? colourByAnnotationId(d.readings, d.readingAnnotationsByObject[objectId] ?? {}) : {};
  }

  // 1489 emphasis — id → visible annotation, built from the SAME source the canvas renders
  // (annotationsOf = base + active reading), so base notes pick up emphasis too (never hue, ADR-0007).
  function annotationById(objectId: string): Record<string, W3CAnnotation> {
    const m: Record<string, W3CAnnotation> = {};
    for (const a of annotationsOf(objectId)) if (a.id) m[a.id] = a;
    return m;
  }

  function readingStyleOf(objectId: string): (id: string) => MarkerStyle | undefined {
    const readings = deps.data()?.readings ?? [];
    const annBy = annotationById(objectId);
    const notes = annotationsOf(objectId);
    const number = new Map(noteGroups(notes, readings, chosen).flatMap((g) => g.notes).map((a, i) => [a.id, i + 1]));
    const hovered = hoverNote; // captured per mint — the read that re-mints identity
    return (id) => {
      const note = annBy[id];
      if (!note) return readingMarkerStyle(BASE_MARKER, "normal");
      const { colour, shape } = noteLook(note, readings);
      // Outlines only: a colour over the picture hides what the note is about, and a note on a whole leaf tints all of
      // it. The note that the pointer is on in the list has a very light one.
      const style = { ...readingMarkerStyle(colour, emphasisOf(note), { highlighted: hovered === id }), fillOpacity: hovered === id ? 0.08 : 0 };
      return hasNumber(!!readingIdOf(note), notes.length) ? { ...style, pin: { text: String(number.get(id)), shape } } : style;
    };
  }

  // The frame draws over the light-table canvas (#181714), where the green base is the established
  // normal, so it uses the reading colour or the green base with no contrast rescue yet.
  // TODO(0045): surface-aware contrast rescue to golden-amber (--accent-2 #d6a23e) — needs the actual
  // surface luminance under the frame (light-table vs grey overlay vs photo region), not a fixed pair.
  function frameFor(objectId: string, w?: number, h?: number): { markId: string; colour: string } | null {
    const colourBy = readingColourById(objectId);
    for (const a of annotationsOf(objectId)) {
      if (!a.id) continue;
      if (isWholeObjectFor(selectorOf(a), w ?? 0, h ?? 0, wholeObjectFlagOf(a))) {
        return { markId: a.id, colour: colourBy[a.id] ?? BASE_MARKER };
      }
    }
    return null;
  }

  return {
    get activeReading() {
      return activeReading;
    },
    set activeReading(v: string | null) {
      choose(v);
    },
    get isChosen() {
      return picked !== undefined;
    },
    get comparedReading() {
      return comparedReading;
    },
    set comparedReading(v: string | null) {
      comparedReading = v === activeReading ? null : v;
    },
    get chosen() {
      return chosen;
    },
    get notesHidden() {
      return notesHidden;
    },
    set notesHidden(v: boolean) {
      notesHidden = v;
    },
    get hoverNote() {
      return hoverNote;
    },
    set hoverNote(v: string | null) {
      hoverNote = v;
    },
    annotationsOf,
    noteCountOf,
    noneHere,
    readingCountOf,
    readingColourById,
    readingStyleOf,
    frameFor,
  };
}
