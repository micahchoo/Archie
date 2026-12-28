// The acts that one line of the screen can take back, newest first. App has two: one for the exhibit that is open,
// and one for the library.
export interface Act {
  /** What was done, as one sentence. Null = there is nothing left to take back; the line then offers the act before it. */
  message: () => string | null;
  /** False = it did not work, so the act stays on offer. */
  undo: () => void | Promise<boolean>;
}

export function createUndoLine(canWrite: () => boolean) {
  let acts = $state.raw<Act[]>([]);
  // Newest first, and stop there: an older act on many items is slow to ask, and this runs at every change.
  const newest = $derived.by(() => {
    if (!canWrite()) return undefined;
    for (let i = acts.length - 1; i >= 0; i--) if (acts[i]!.message() !== null) return acts[i];
    return undefined;
  });
  return {
    get message(): string | null { return newest?.message() ?? null; },
    offer(act: Act) { acts = [...acts, act]; },
    async undo() {
      const act = newest;
      if (!act) return;
      acts = acts.filter((a) => a !== act);
      if ((await act.undo()) === false) acts = [...acts, act];
    },
    clear() { acts = []; },
  };
}
export type UndoLine = ReturnType<typeof createUndoLine>;
