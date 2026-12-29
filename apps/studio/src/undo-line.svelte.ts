// The line on the screen that says what was just done, with its Undo. App has two: one for the library, and one for the
// exhibit that is open. The line offers the newest act only, and goes when that is taken back: a second press on Undo,
// out of habit, must not take back something else that the author has forgotten. The older acts are for ⌘Z, where one
// more press is known to go one step further, and the library's line says which.
import { shownKeys, type OtherAct } from "@render/core";
import type { UndoWire } from "./undo-wire.js";

/** `kept`: after its Undo, what stays because somebody changed it since, as one sentence. */
export type Act = OtherAct & { kept?: () => string | null };

/** One sentence more in the line, with its own act, or with the way to what it speaks of. */
export type More = { text: string; label: string } & ({ run: () => void; href?: undefined } | { href: string; run?: undefined });

/** One more after each Undo and Redo. A field is made again then ({#key}): the browser's own Undo in it remembers
 *  positions in a text that is no longer there, and would mix the two. `said`: what was taken back, for a screen reader,
 *  because the line only goes. App has the status. */
export const undone = $state({ turn: 0, said: "" });
const starts = () => { undone.turn += 1; undone.said = ""; };
const sentence = (verb: string, what: string) => `${verb}: ${what.replace(/\.?$/, ".")}`;
const says = (what: string, verb = "Undone") => { undone.said = sentence(verb, what); };

/** The library's acts. An Undo by the keys can change exhibits that are not on the screen, so the line stays and says what it
 *  took back. A screen reader reads it there too. */
export function createUndoLine(canWrite: () => boolean) {
  let acts = $state.raw<Act[]>([]);
  let quiet = $state(false); // no newer act than the last Undo, or than the press on its cross
  let told = $state<string | null>(null); // what that Undo took back, and what it left
  // Newest first, and stop there: an older act on many items is slow to ask, and this runs at every change.
  const newest = $derived.by(() => {
    if (!canWrite()) return undefined;
    for (let i = acts.length - 1; i >= 0; i--) if (acts[i]!.message() !== null) return acts[i];
    return undefined;
  });
  return {
    /** For the line on the screen. After an Undo it says what that did, until the next act. */
    get message(): string | null {
      const next = newest?.message() ?? null;
      if (!quiet) return next;
      return told && next ? `${told} ${sentence(`${shownKeys("⌘Z")} again takes back`, next)}` : told;
    },
    /** The line only tells something: its button would take back an older act. */
    get tells(): boolean { return quiet && told !== null; },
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
      told = null;
      const what = act.message(), wait = act.undo();
      starts();
      if ((await wait) === false) { acts = [...acts, act]; quiet = false; return; }
      told = [sentence("Undone", what!), act.kept?.()].filter(Boolean).join(" ");
    },
    /** The line goes. ⌘Z still takes the acts back. */
    dismiss() { quiet = true; told = null; },
    clear() { acts = []; told = null; },
  };
}

/** The exhibit's line. Its acts are in one list with the note changes (undo-wire.ts), so ⌘Z takes the newest of all.
 *  The note changes have their own buttons, so the line does not speak of them. `changed` is read to look again. */
export function createExhibitLine(wire: UndoWire, canWrite: () => boolean, changed: () => void) {
  let quiet = $state(false);
  let kept = $state<string | null>(null);
  let waiting = $state.raw<readonly Act[]>([]);
  const shown = $derived.by(() => {
    changed();
    return quiet || !canWrite() ? undefined : [...wire.others()].reverse().find((act) => !waiting.includes(act) && act.message() !== null);
  });
  async function take(act: Act | undefined, undo: () => void | Promise<void>) {
    const before = wire.others().length, what = act?.message();
    quiet = true;
    kept = null;
    const wait = undo();
    starts();
    if (wait) await wait;
    if (wait && wire.others().length === before) quiet = false; // it did not work
    else if (what) says(what);
    kept = act?.kept?.() ?? null;
  }
  return {
    get message(): string | null { return shown?.message() ?? (quiet ? kept : null); },
    get tells(): boolean { return quiet && kept !== null; },
    /** `later`: the act is in its place at once, and the line comes then. */
    offer(act: Act, later?: Promise<void>) {
      wire.offer(act);
      undone.said = "";
      if (!later) { quiet = false; return; }
      waiting = [...waiting, act];
      void later.then(() => { waiting = waiting.filter((a) => a !== act); if (wire.others().includes(act)) quiet = false; });
    },
    /** The act that the line names. */
    async undo() {
      const act = shown; // `take` empties the line first
      if (act) await take(act, () => wire.undoOther(act));
    },
    /** The newest act of all. */
    undoNewest() {
      if (wire.newest !== "notes") return canWrite() ? take(wire.newest ?? undefined, () => wire.undo()) : Promise.resolve();
      void wire.undo();
      starts();
      says("note change");
      return Promise.resolve();
    },
    redo() { if (!wire.canRedo) return; kept = null; wire.redo(); starts(); says("note change", "Redone"); },
    /** The line goes. ⌘Z still takes the act back, or it would skip it. */
    dismiss() { quiet = true; kept = null; },
    clear() { kept = null; wire.forgetOthers(); },
  };
}
