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
  /** The same notes in the order of the host's list: Previous and Next follow it. Absent ⇒ no Previous and
   *  Next (a recording: its lines and its time map are the way through). */
  listed?: () => W3CAnnotation[];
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

export interface NoteParts {
  media: NoteMediaItem[];
  text: string;
}

/** The note surface one host owns: what the templates render from, and the changes to it. */
export interface NoteSurface {
  // State (get/set so `bind:selected={surface.selected}` on Canvas keeps working).
  selected: string | null;
  lightbox: NoteLightboxState | null;
  // Derived content for the mounts.
  current: W3CAnnotation | null;
  noteParts: NoteParts;
  geoCoord: string | null;
  tags: string[];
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
  /** A media tile was clicked: open the lightbox at that index. */
  media(index: number): void;
  openFinder(tag: string): void;
  closeLightbox(): void;
  /** The item or the section changed: nothing of the last one stays open. */
  reset(): void;
}

const EMPTY_PARTS: NoteParts = { media: [], text: "" };

export function createNoteSurface(deps: NoteSurfaceDeps): NoteSurface {
  let selected = $state<string | null>(deps.initialSelected ?? null);
  let lightbox = $state<NoteLightboxState | null>(null);

  const current = $derived.by(() => deps.annotations().find((it) => it.id === selected) ?? null);
  const noteParts = $derived.by(() => (current ? splitNoteMedia(deps.textOf(current)) : EMPTY_PARTS));
  const geoCoord = $derived.by(() => {
    if (!current) return null;
    const g = geoOf(current);
    return g ? formatLngLat(geoCenter(g)) : null;
  });
  const tags = $derived.by(() => (deps.onopenfinder && current ? tagsOfAnnotation(current) : []));
  const eyebrow = $derived.by(() => deps.eyebrow());
  const listed = $derived.by(() => deps.listed?.() ?? []);
  const place = $derived.by<NotePlace | null>(() => {
    const index = listed.findIndex((n) => n.id === selected);
    if (index < 0 || listed.length < 2) return null;
    const label = (n: W3CAnnotation | undefined) => n && (stripMarkdown(deps.textOf(n)).slice(0, 80) || "a note without text");
    return { index, total: listed.length, prevLabel: label(listed[index - 1]), nextLabel: label(listed[index + 1]) };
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
    get noteParts() {
      return noteParts;
    },
    get geoCoord() {
      return geoCoord;
    },
    get tags() {
      return tags;
    },
    get eyebrow() {
      return eyebrow;
    },
    get place() {
      return place;
    },
    textOf: deps.textOf,
    step(delta) {
      const next = place && listed[place.index + delta];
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
    media(index: number) {
      lightbox = { media: noteParts.media, text: noteParts.text, index };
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
