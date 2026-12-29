// An act that changes the whole library can't begin while Archie still reads the library for a copy, or writes it to the
// linked folder, as it does after each change. That ends by itself, so the act waits for it and then goes on.
import type { LibrarySpace } from "./unused-media.js";

type State = ReturnType<LibrarySpace["state"]>;
/** How an act waits. */
export interface Wait {
  /** What it waits for, as a sentence for the person; then null, when it goes on. */
  tell(why: string | null): void;
  /** The person stops the wait. */
  signal?: AbortSignal;
}

/** Why the act can't be made now, for one that did not wait to the end. */
export function stillCopying({ copying, busy }: State): string | null {
  if (copying) return "Archie is still making a copy of your library. Wait until it is finished, then try again.";
  return busy ? "Archie is still reading or writing your folder or file. Wait a moment, then try again." : null;
}

/** Wait until nothing copies the library, or until the act can't be made at all. False: the person stopped it. */
export async function copyEnds(state: () => State, { tell, signal }: Wait): Promise<boolean> {
  let said: string | null = null;
  for (;;) {
    if (signal?.aborted) return false;
    const { readOnly, importing, copying, busy } = state(), waits = !readOnly && !importing && (copying || busy);
    const why = !waits ? null : `Archie is still ${copying ? "making a copy of your library" : "reading or writing your folder or file"}. This goes on by itself when that is finished.`;
    if (why !== said) tell(said = why);
    if (!waits) return true;
    await new Promise((go) => setTimeout(go, 200)); // who reads for a copy is counted in a plain number, which tells nobody
  }
}
/** For an Undo: no window is open, so nothing could stop a long wait. */
export const shortWait = (tell: Wait["tell"]): Wait => ({ tell, signal: AbortSignal.timeout(30_000) });
