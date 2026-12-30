// All items that one "Add media" brings to an exhibit are one step for Undo and Redo, however many files. Undo works while
// they still come in too: it ends the import. The library's Undo of an import (undo-import.ts) waits for the end instead,
// because it takes whole exhibits, and these have a Stop.
import type { Act } from "./undo-line.svelte.js";

export interface AddedItemsDeps {
  /** The names of those of these items that are in the exhibit now. */
  names: (ids: ReadonlySet<string>) => string[];
  /** Take these items out, with the notes on them. Returns the way back, or null when that is refused. The bytes stay in
   *  the browser's store, so the way back is open for as long as the step is remembered. */
  takeOut: (ids: ReadonlySet<string>) => (() => void) | null;
}

export function addedItems({ names, takeOut }: AddedItemsDeps) {
  const ids = new Set<string>();
  let isStopped = false, isRunning = true;
  let back: (() => void) | null = null;
  const act: Act = {
    message: () => {
      const there = names(ids);
      // Nothing came yet, but it is the last act: ⌘Z ends it, and must not reach the act before it.
      if (there.length === 0) return isRunning && !isStopped ? "Adding media." : null;
      return there.length === 1 ? `Added “${there[0]}”.` : `Added ${there.length} items.`;
    },
    undo: () => {
      const way = takeOut(ids);
      if (!way) return Promise.resolve(false);
      isStopped = true;
      back = way;
    },
    redo: () => { back?.(); back = null; },
  };
  return {
    act,
    /** These came in. */
    add(more: readonly string[]) { for (const id of more) ids.add(id); },
    /** The import is over. */
    end() { isRunning = false; },
    /** Undo came while the import ran: nothing more may come in, and there is nothing to say. */
    get isStopped() { return isStopped; },
  };
}
