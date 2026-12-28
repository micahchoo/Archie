// The line on the screen that says what was just done, with its Undo. App has two: one for the library, and one for the
// exhibit that is open. The line offers the newest act only, and goes when that is taken back: a second press on Undo,
// out of habit, must not take back something else that the author has forgotten. The older acts are for ⌘Z, where one
// more press is known to go one step further.
import type { OtherAct as Act } from "@render/core";
import type { UndoWire } from "./undo-wire.js";

export type { Act };

/** One more after each Undo and Redo. A field is made again then ({#key}): the browser's own Undo in it remembers
 *  positions in a text that is no longer there, and would mix the two. */
export const undone = $state({ turn: 0 });

/** The library's acts. */
export function createUndoLine(canWrite: () => boolean) {
  let acts = $state.raw<Act[]>([]);
  let quiet = $state(false); // the last thing that happened here was an Undo
  // Newest first, and stop there: an older act on many items is slow to ask, and this runs at every change.
  const newest = $derived.by(() => {
    if (!canWrite()) return undefined;
    for (let i = acts.length - 1; i >= 0; i--) if (acts[i]!.message() !== null) return acts[i];
    return undefined;
  });
  return {
    /** For the line on the screen. Null after an Undo, until the next act. */
    get message(): string | null { return quiet ? null : newest?.message() ?? null; },
    /** For ⌘Z. */
    get canUndo(): boolean { return newest !== undefined; },
    offer(act: Act, later?: Promise<void>) {
      if (later) return void later.then(() => this.offer(act));
      acts = [...acts, act];
      quiet = false;
    },
    async undo() {
      const act = newest;
      if (!act) return;
      acts = acts.filter((a) => a !== act);
      quiet = true;
      const wait = act.undo();
      undone.turn += 1;
      if ((await wait) === false) { acts = [...acts, act]; quiet = false; }
    },
    clear() { acts = []; },
  };
}

/** The exhibit's line. Its acts are in one list with the note changes (undo-wire.ts), so ⌘Z takes the newest of all.
 *  The note changes have their own buttons, so the line does not speak of them. `changed` is read to look again. */
export function createExhibitLine(wire: UndoWire, canWrite: () => boolean, changed: () => void) {
  let quiet = $state(false);
  let waiting = $state.raw<readonly Act[]>([]);
  const shown = $derived.by(() => {
    changed();
    return quiet || !canWrite() ? undefined : [...wire.others()].reverse().find((act) => !waiting.includes(act) && act.message() !== null);
  });
  async function take(undo: () => void | Promise<void>) {
    const before = wire.others().length;
    quiet = true;
    const wait = undo();
    undone.turn += 1;
    if (!wait) return;
    await wait;
    if (wire.others().length === before) quiet = false; // it did not work
  }
  return {
    get message(): string | null { return shown?.message() ?? null; },
    /** `later`: the act is in its place at once, and the line comes then. */
    offer(act: Act, later?: Promise<void>) {
      wire.offer(act);
      if (!later) { quiet = false; return; }
      waiting = [...waiting, act];
      void later.then(() => { waiting = waiting.filter((a) => a !== act); if (wire.others().includes(act)) quiet = false; });
    },
    /** The act that the line names. */
    async undo() {
      const act = shown; // `take` empties the line first
      if (act) await take(() => wire.undoOther(act));
    },
    /** The newest act of all. */
    undoNewest() {
      if (wire.newest !== "notes") return canWrite() ? take(() => wire.undo()) : Promise.resolve();
      void wire.undo();
      undone.turn += 1;
      return Promise.resolve();
    },
    redo() { wire.redo(); undone.turn += 1; },
    /** The line goes. ⌘Z still takes the act back, or it would skip it. */
    dismiss() { quiet = true; },
    clear() { wire.forgetOthers(); },
  };
}
