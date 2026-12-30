// Where a visitor was in an exhibit's grid, kept with the host's history entries. Opening an item adds an
// entry, so Back is the way up; the entry left behind says how to show the grid again. Kept there and not in
// a component, it is still right after a reload, and after a link to another note loads the exhibit again.
// React Router's ScrollRestoration keys scroll positions by history entry too.
import type { ExhibitPage } from "@render/core";
import type { ReaderHost } from "./reader-host.js";

/** The grid as the visitor left it. */
export interface GridPlace {
  query: string;
  /** How far it was scrolled, when they left it for another page of the exhibit. */
  top?: number;
  /** The item they opened, and how far its card was from the top of the scrolling area. */
  opened?: { id: string; top: number };
}

/** The list of notes as the visitor left it. */
export interface NotesPlace {
  query: string;
  /** A reading's id, "general", or "" for all. */
  reading: string;
  top: number;
  /** The note they opened: the way back leads to its row. */
  opened?: string;
}

/** The section that the visitor was at, and how far down in it. */
export interface StoryPlace { section: string; line: number | undefined }

/** On the grid's entry: `grid`, on that of the notes: `notes`, and on that of the narrative: `story`. On an item's: `page`, where it was opened, and `from`,
 *  the search of the grid it was found with, or null. */
type EntryState = { grid?: GridPlace; notes?: NotesPlace; story?: StoryPlace; from?: string | null; page?: ExhibitPage } | null;

export function exhibitPlace(host: ReaderHost) {
  const entry = (): EntryState => host.read().state as EntryState;
  return {
    gridHere: (): GridPlace | undefined => entry()?.grid,
    notesHere: (): NotesPlace | undefined => entry()?.notes,
    storyHere: (): StoryPlace | undefined => entry()?.story,
    /** Undefined when the item was not opened from this exhibit, so that Back would leave it. */
    itemFrom: (): string | null | undefined => entry()?.from,
    /** The page that the item of this entry was opened from. */
    pageBehind: (): ExhibitPage | undefined => entry()?.page,
    /** Say how the grid looks, on the entry that shows it. Without a place: nothing to show again. */
    keepGrid(grid?: GridPlace): void {
      host.replace({ hash: host.read().hash, state: grid ? { grid } : null });
    },
    keepNotes(notes: NotesPlace): void {
      host.replace({ hash: host.read().hash, state: { notes } });
    },
    keepStory(story: StoryPlace): void {
      host.replace({ hash: host.read().hash, state: { story } });
    },
    /** Add the entry of an item. Its address follows when the reader opens (`locus` in ExhibitView). */
    addItemEntry(page: ExhibitPage, from: string | null): void {
      host.push({ hash: host.read().hash, state: { page, from } });
    },
  };
}
