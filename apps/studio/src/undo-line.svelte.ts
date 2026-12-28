// What one screen can take back, newest first. App has two: one for the exhibit that is open, and one for the library.
// The line on the screen offers the newest act only, and goes when that is taken back: a second press on Undo, out of
// habit, must not take back something else that the author has forgotten. The older acts are for ⌘Z, where one more
// press is known to go one step further.
export interface Act {
  /** What was done, as one sentence. Null = there is nothing left to take back; the act before it is then the newest. */
  message: () => string | null;
  /** False = it did not work, so the act stays on offer. */
  undo: () => void | Promise<boolean>;
}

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
    offer(act: Act) { acts = [...acts, act]; quiet = false; },
    async undo() {
      const act = newest;
      if (!act) return;
      acts = acts.filter((a) => a !== act);
      quiet = true;
      if ((await act.undo()) === false) { acts = [...acts, act]; quiet = false; }
    },
    clear() { acts = []; },
  };
}
export type UndoLine = ReturnType<typeof createUndoLine>;
