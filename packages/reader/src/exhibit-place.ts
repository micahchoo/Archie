// Where a visitor was in an exhibit's grid, kept with the host's history entries. Opening an item adds an
// entry, so Back is the way up; the entry left behind says how to show the grid again. Kept there and not in
// a component, it is still right after a reload, and after a link to another note loads the exhibit again.
// React Router's ScrollRestoration keys scroll positions by history entry too.
import type { ReaderHost } from "./reader-host.js";

/** The grid as the visitor left it. */
export interface GridPlace {
  query: string;
  /** How far it was scrolled, when they left it for another page of the exhibit. */
  top?: number;
  /** The item they opened, and how far its card was from the top of the scrolling area. */
  opened?: { id: string; top: number };
}

/** On the grid's entry: `grid`. On an item's: `from`, the search it was found with, or null from a story. */
type EntryState = { grid?: GridPlace; from?: string | null } | null;

export function exhibitPlace(host: ReaderHost) {
  const entry = (): EntryState => host.read().state as EntryState;
  return {
    gridHere: (): GridPlace | undefined => entry()?.grid,
    /** Undefined when the item was not opened from this exhibit, so that Back would leave it. */
    itemFrom: (): string | null | undefined => entry()?.from,
    /** Say how the grid looks, on the entry that shows it. Without a place: nothing to show again. */
    keepGrid(grid?: GridPlace): void {
      host.replace({ hash: host.read().hash, state: grid ? { grid } : null });
    },
    /** Add the entry of an item. Its address follows when the reader opens (`locus` in ExhibitView). */
    addItemEntry(from: string | null): void {
      host.push({ hash: host.read().hash, state: { from } });
    },
  };
}
