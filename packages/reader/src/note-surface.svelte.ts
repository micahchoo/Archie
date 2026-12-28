// The open note of one item: which it is, what it says, and the way to the one before and after it. Reader,
// NarrativeReader and MediaPlayer each make one. The host keeps what is its own: the binding to the canvas
// (`bind:selected`) or to the player (`onSelect`), the Escape ladder's steps up, and the call of `reset()` when the item
// or the section changes.
import {
  splitNoteMedia,
  stripMarkdown,
  tagsOfAnnotation,
  geoOf,
  geoCenter,
  formatLngLat,
  type NoteMediaItem,
  type W3CAnnotation,
} from "@render/core";
import { noteInReading } from "./note-list.js";

export interface NoteSurfaceDeps {
  /** The host's LIVE note list (a closure over its `annotations` prop). Re-read per render, so the
   *  derived `current` tracks object/reading changes the same way the inline `$derived` did. */
  annotations: () => W3CAnnotation[];
  /** The same notes in the order of the host's list, as they open: one, or two that are compared. Previous and Next
   *  follow it. Absent ⇒ no Previous and Next (a recording: its lines and its time map are the way through). */
  listed?: () => W3CAnnotation[][];
  /** The words of a note. A line of a transcript carries a purpose of its own, which `commentOfAnnotation` does not
   *  match, so a recording needs `transcriptTextOf`. */
  textOf: (note: W3CAnnotation) => string;
  /** What the note is on: the item, or in a narrative "Section · item". */
  eyebrow: () => string;
  /** A tag chip was clicked (Q-4) — open the mode-independent finder pre-scoped with that tag.
   *  Absent ⇒ the surface renders NO tags at all: a tag chip
   *  with no handler is a control that renders and does nothing. A host passes its own optional prop
   *  through as a getter; a closure around the prop always exists, so the gate could never close. */
  onopenfinder?: ((tag: string) => void) | undefined;
  /** The host's canvas-binding callback — what selecting a note does BEYOND the surface. The
   *  spatial readers pass nothing (their Canvas is bound via `bind:selected` + `zoomOnSelect`);
   *  the AV player passes a seek closure so one click both selects and travels the recording. */
  onSelect?: (noteId: string) => void;
  /** Deep-link arrival seed: land selected on this note on mount (Reader/NarrativeReader pass
   *  `initialSelected`). Seed-once by design, exactly like the old `$state(initialSelected)`. */
  initialSelected?: string | null;
}

/** The lightbox payload — the note's full content plus the tile index that opened it. */
export interface NoteLightboxState {
  media: NoteMediaItem[];
  text: string;
  index: number;
}

/** Where the open note is in the list, and what Previous and Next lead to (undefined at an end). */
export interface NotePlace {
  index: number;
  total: number;
  prevLabel: string | undefined;
  nextLabel: string | undefined;
}

/** What a note says, for the one component that shows it. */
export interface NoteWords {
  text: string;
  media: NoteMediaItem[];
  /** Longitude and latitude, for a note on a map. */
  geo: string | null;
  tags: string[];
  /** The name that the author gave in Studio to go with the notes. Null: none was given. */
  author: string | null;
  /** Nobody has changed the note since it was written. */
  isFirstVersion: boolean;
}

/** The note surface one host owns: what the templates render from, and the changes to it. */
export interface NoteSurface {
  // State (get/set so `bind:selected={surface.selected}` on Canvas keeps working).
  selected: string | null;
  lightbox: NoteLightboxState | null;
  // Derived content for the mounts.
  current: W3CAnnotation | null;
  wordsOf(note: W3CAnnotation): NoteWords;
  eyebrow: string;
  /** Null when there is no other note to go to. */
  place: NotePlace | null;
  textOf(note: W3CAnnotation): string;
  // Transitions.
  /** Open the note before or after this one in the list. */
  step(delta: -1 | 1): void;
  /** Change the reading with `change`, and stay at the open note's place: see `noteInReading`. */
  changeReading(reading: string | null, change: (reading: string | null) => void): void;
  /** Select a note (marker/list click) — applies the host's canvas-binding callback too. */
  open(noteId: string): void;
  close(): void;
  /** A media tile of a note was clicked: open the lightbox at that index. */
  media(note: W3CAnnotation, index: number): void;
  openFinder(tag: string): void;
  closeLightbox(): void;
  /** The item or the section changed: nothing of the last one stays open. */
  reset(): void;
}

export function createNoteSurface(deps: NoteSurfaceDeps): NoteSurface {
  let selected = $state<string | null>(deps.initialSelected ?? null);
  let lightbox = $state<NoteLightboxState | null>(null);

  const current = $derived.by(() => deps.annotations().find((it) => it.id === selected) ?? null);
  function wordsOf(note: W3CAnnotation): NoteWords {
    const geo = geoOf(note);
    const { creator, created, modified } = note;
    const names = typeof creator === "object" ? [creator.name ?? []].flat() : []; // an address is not a name
    return {
      ...splitNoteMedia(deps.textOf(note)),
      geo: geo ? formatLngLat(geoCenter(geo)) : null,
      tags: deps.onopenfinder ? tagsOfAnnotation(note) : [],
      author: names.map((name) => name.trim()).filter(Boolean).join(", ") || null,
      // The published name is that of the last editor. It is the writer's only while nobody has changed the note.
      isFirstVersion: created !== undefined && created === modified,
    };
  }
  const eyebrow = $derived.by(() => deps.eyebrow());
  const listed = $derived.by(() => deps.listed?.() ?? []);
  const at = $derived(listed.findIndex((notes) => notes.some((n) => n.id === selected)));
  const place = $derived.by<NotePlace | null>(() => {
    if (at < 0 || listed.length < 2) return null;
    const label = (notes: W3CAnnotation[] | undefined) => notes && (stripMarkdown(deps.textOf(notes[0]!)).slice(0, 80) || "a note without text");
    return { index: listed.slice(0, at).flat().length, total: listed.flat().length, prevLabel: label(listed[at - 1]), nextLabel: label(listed[at + 1]) };
  });

  return {
    get selected() {
      return selected;
    },
    set selected(v: string | null) {
      selected = v;
    },
    get lightbox() {
      return lightbox;
    },
    get current() {
      return current;
    },
    wordsOf,
    get eyebrow() {
      return eyebrow;
    },
    get place() {
      return place;
    },
    textOf: deps.textOf,
    step(delta) {
      const next = at >= 0 && listed[at + delta]?.[0];
      if (next) selected = next.id;
    },
    changeReading(reading, change) {
      const open = current;
      change(reading);
      if (open) selected = noteInReading(open, deps.annotations(), reading)?.id ?? null;
    },
    open(noteId: string) {
      selected = noteId;
      deps.onSelect?.(noteId);
    },
    close() {
      selected = null;
    },
    media(note, index) {
      const { media, text } = wordsOf(note);
      lightbox = { media, text, index };
    },
    openFinder(tag: string) {
      deps.onopenfinder?.(tag);
    },
    closeLightbox() {
      lightbox = null;
    },
    reset() {
      selected = null;
      lightbox = null;
    },
  };
}
