// The line on the screen that says what was just done, with its Undo. App has two: one for the library, and one for the
// exhibit that is open. Its Undo takes back the last thing that the author did, or there is no line: a newer act of any
// kind ends it, and so does an Undo, because a second press out of habit must not take back something that the author has
// forgotten. The older acts are for ⌘Z, where one more press is known to go one step further, and the library's line says
// which. Prior art: a new Snackbar of Android takes the place of the one before it.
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

/** What the line is about. With `later`, a promise for the end of a press, it changes only then: the line moves the page,
 *  and what is pressed would move away. What comes after it in that press counts, and not the earlier change. */
function createLast<T>() {
  let last = $state.raw<T | undefined>();
  let undoing = false, turn = 0;
  return {
    get now() { return last; },
    /** Without a word about a newer act. A change that still waits for the end of its press is over then too: on a slow computer
     *  an Undo can come before it, and what the Undo said would go. */
    set now(it) { turn++; last = it; },
    change(it: T | undefined, later: Promise<void> | undefined, then: () => void) {
      if (undoing) return; // what an Undo writes is no newer act
      const mine = ++turn, go = () => { if (mine === turn) { last = it; then(); } };
      if (later) void later.then(go);
      else go();
    },
    async undo(run: () => void | Promise<unknown>) {
      undoing = true;
      try { return await run(); } finally { undoing = false; }
    },
  };
}

/** The library's acts. An Undo by the keys can change exhibits that are not on the screen, so the line stays and says what it
 *  took back. A screen reader reads it there too. */
export function createUndoLine(canWrite: () => boolean) {
  let acts = $state.raw<Act[]>([]);
  const last = createLast<Act>();
  let told = $state<string | null>(null); // what the last Undo took back, and what it left
  const forget = () => { told = null; };
  // Newest first, and stop there: an older act on many items is slow to ask, and this runs at every change.
  const newest = $derived.by(() => {
    if (!canWrite()) return undefined;
    for (let i = acts.length - 1; i >= 0; i--) if (acts[i]!.message() !== null) return acts[i];
    return undefined;
  });
  return {
    /** For the line on the screen. After an Undo it says what that did, until the next act. */
    get message(): string | null {
      if (last.now) return canWrite() ? last.now.message() : null;
      const next = told && newest?.message();
      return next ? `${told} ${sentence(`${shownKeys("⌘Z")} again takes back`, next)}` : told;
    },
    /** The line only tells something: its button would take back an older act. */
    get tells(): boolean { return !last.now && told !== null; },
    /** For ⌘Z. */
    get canUndo(): boolean { return newest !== undefined; },
    /** `later`: the act is in its place at once, and the line comes then. */
    offer(act: Act, later?: Promise<void>) { acts = [...acts, act]; last.change(act, later, forget); },
    async undo() {
      const act = newest;
      if (!act) return;
      acts = acts.filter((a) => a !== act);
      last.now = undefined;
      told = null;
      const what = act.message(), wait = last.undo(() => act.undo() as void | Promise<unknown>);
      starts();
      if ((await wait) === false) { acts = [...acts, act]; last.now = act; return; }
      told = [sentence("Undone", what!), act.kept?.()].filter(Boolean).join(" ");
    },
    /** The author did something else. */
    passed(later?: Promise<void>) { last.change(undefined, later, forget); },
    /** The line goes. ⌘Z still takes the acts back. */
    dismiss() { last.now = undefined; told = null; },
    clear() { acts = []; last.now = undefined; told = null; },
  };
}

/** The exhibit's line. Its acts are in one list with the note changes (undo-wire.ts), so ⌘Z takes the newest of all.
 *  Of the note changes only a deletion has a line: the note itself is not there to show what happened. `changed` is read
 *  to look again. */
export function createExhibitLine(wire: UndoWire, canWrite: () => boolean, changed: () => void) {
  const last = createLast<Act | { note: string; message: () => string }>();
  let told = $state<string | null>(null); // what an Undo took back that nobody saw named, and what it left
  const forget = () => { told = null; };
  const shown = $derived.by(() => { changed(); return canWrite() ? last.now?.message() ?? null : null; });
  const deletedNote = () => (shown !== null && last.now && "note" in last.now ? last.now.note : null);
  async function take(act: Act | undefined, undo: () => void | Promise<void>) {
    const before = wire.others().length, what = act?.message(), wasNamed = last.now === act;
    last.now = undefined;
    told = null;
    let slow = false;
    const done = last.undo(() => { const wait = undo(); slow = wait !== undefined; return wait; });
    starts();
    if (slow) await done;
    if (slow && wire.others().length === before) last.now = act; // it did not work
    else if (what) says(what);
    // What the line had named is known. Another act can be off the screen, or on another page, so the line says it.
    told = [what && !wasNamed ? sentence("Undone", what) : null, act?.kept?.()].filter(Boolean).join(" ") || null;
  }
  return {
    get message(): string | null { return shown ?? told; },
    get tells(): boolean { return shown === null && told !== null; },
    /** `later`: as above. */
    offer(act: Act, later?: Promise<void>) {
      wire.offer(act);
      undone.said = "";
      last.change(act, later, forget);
    },
    /** An act that the author sees where it is done, so it needs no line. ⌘Z takes it back in its turn, and says so. */
    offerSilently(act: Act, later?: Promise<void>) {
      wire.offer(act);
      undone.said = "";
      last.change(undefined, later, forget);
    },
    /** An act that began earlier has ended. It gets the line, unless the author did something since. */
    ended(act: Act) { if (wire.newest === act) last.change(act, undefined, forget); },
    /** Is the line about this act? */
    names(act: Act): boolean { return shown !== null && last.now === act; },
    /** This note was just deleted, by `wire.deleteNote`: its Undo is that of the note changes. */
    deleted(note: string, message: string) { undone.said = ""; last.change({ note, message: () => message }, undefined, forget); },
    /** The note that the line is about. */
    get deletedNote(): string | null { return deletedNote(); },
    /** The act that the line names. */
    async undo() {
      const act = last.now; // `take` empties the line first
      if (act && !("note" in act)) await take(act, () => wire.undoOther(act));
    },
    /** The newest act of all. */
    undoNewest() {
      if (wire.newest !== "notes") return canWrite() ? take(wire.newest ?? undefined, () => wire.undo()) : Promise.resolve();
      const what = deletedNote() ? shown! : "note change";
      last.now = undefined;
      told = null;
      void wire.undo();
      starts();
      says(what);
      return Promise.resolve();
    },
    async redo() {
      if (!wire.canRedo) return;
      last.now = undefined;
      told = null;
      await last.undo(() => {
        const act = wire.redo(), what = act === "notes" ? "note change" : act?.message();
        starts();
        if (!what) return;
        says(what, "Redone");
        if (act !== "notes") told = sentence("Redone", what);
      });
    },
    /** The author did something else. */
    passed(later?: Promise<void>) { last.change(undefined, later, forget); },
    /** The line goes. ⌘Z still takes the act back, or it would skip it. */
    dismiss() { last.now = undefined; told = null; },
    clear() { last.now = undefined; told = null; wire.forgetOthers(); },
  };
}
