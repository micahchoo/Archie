// Where a visitor was in an exhibit's grid, kept in the browser's own history entries. Opening an item adds
// an entry, so browser Back is the way up; the entry left behind says how to show the grid again. Kept there
// and not in a component, it is still right after a reload, and after a link to another note loads the
// exhibit again. React Router's ScrollRestoration keys scroll positions by history entry too.

/** The grid as the visitor left it. */
export interface GridPlace {
  query: string;
  /** The item they opened, and how far its card was from the top of the scrolling area. */
  opened?: { id: string; top: number };
}

/** On the grid's entry: `grid`. On an item's: `from`, the search it was found with, or null from a story. */
type EntryState = { grid?: GridPlace; from?: string | null } | null;

const entry = (): EntryState => history.state as EntryState;

export const gridHere = (): GridPlace | undefined => entry()?.grid;
/** Undefined when the item was not opened from this exhibit, so that Back would leave it. */
export const itemFrom = (): string | null | undefined => entry()?.from;

/** Say how the grid looks, on the entry that shows it. Without a place: nothing to show again. */
export function keepGrid(grid?: GridPlace) {
  history.replaceState(grid ? { grid } : null, "");
}

/** Add the entry of an item. Its address follows when the reader opens (`locus` in ExhibitView). */
export function addItemEntry(from: string | null) {
  history.pushState({ from }, "");
}
