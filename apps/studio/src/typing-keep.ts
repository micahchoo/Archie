// Listens to the fields, and keeps the words of the one in use in the file of typing-draft.svelte.ts.
import type { ExhibitMeta, LibraryMeta } from "./store.js";
import { hasParkedNotes } from "./parked-notes.js";
import { safeRemove, safeSet } from "./persisted.js";
import { mayPersist, othersFailed, saveStatus } from "./save-queue.svelte.js";
import { held, store, typing, TYPING_QUEUE, type Live } from "./typing-draft.svelte.js";

const PAUSE = 500, AT_MOST = 2000, LOOK = 250;

/** What the fields held when they were left, for as long as the file can have older words of them. A page that closes
 *  after a correction has no time to write the file (parked-notes.ts), and this storage is synchronous. But a browser writes it to the disk late, or not at all when it is full, so a killed
 *  one can come back with an older note than the file. Each has its time, and the newer one counts. */
export const LEFT_KEY = "archie.typed";
export function noteLeft(): void {
  const left = held.live.filter((d) => d.left && d.written);
  if (left.length > 0) safeSet(LEFT_KEY, JSON.stringify(left));
  else safeRemove(LEFT_KEY);
}

export interface DraftDeps {
  /** The exhibit whose fields are on screen, or null for an example, which keeps nothing. */
  exhibit: () => ExhibitMeta | null | undefined;
  /** The item whose name is on screen. */
  item: () => string;
  library: () => LibraryMeta;
  /** The store has every edit. */
  stored: () => boolean;
}
/** The text that the owner of a field has now, by the field's `data-draft`. Null: the owner is gone. Undefined: not known. */
export type TextOf = (field: string) => string | null | undefined;
type Field = HTMLElement & { value: string; type?: string };

let last = 0;
const now = (): number => (last = Math.max(Date.now(), last + 1)); // a clock can be set back

/** `focused` and `typed`: the field that had the focus, with the text it had then, and the one that was typed in, before
 *  this module was here. */
export function keepDrafts(page: EventTarget, deps: DraftDeps, focused: { el: EventTarget; text: string } | null, typed: EventTarget | null): { left(field: EventTarget): void; follow(textOf: TextOf): void; forget(): void } {
  let el: Field | null = null, draft: Live | null = null; // the field that was typed in, and its draft if it has one
  let before = focused as { el: Field; text: string } | null;
  let soon: ReturnType<typeof setTimeout> | undefined, look: ReturnType<typeof setInterval> | undefined;
  let latest = 0, turn = 0, composing = false;

  function wait() {
    typing.words = "waiting";
    turn++;
    clearTimeout(soon);
    if (composing) return; // half a composition is not a word
    latest ||= Date.now() + AT_MOST;
    soon = setTimeout(keep, Math.max(0, Math.min(PAUSE, latest - Date.now())));
  }
  function keep() {
    clearTimeout(soon);
    latest = 0;
    if (!el || !draft || !mayPersist()) return;
    const mine = turn;
    draft.text = el.value; draft.at = now();
    draft.written = true;
    noteLeft(); // no more: this text is newer than what is noted for the field
    void store().then((ok) => { if (ok && mine === turn && typing.words) typing.words = "kept"; });
  }
  /** A draft goes when the store has what came of it, and not before. */
  function tend() {
    if (!mayPersist()) held.live = []; // the tab that may write has the file now
    else if (deps.stored() && !othersFailed(TYPING_QUEUE) && saveStatus.pending === 0) {
      const waits = held.live.filter((d) => !d.left || hasParkedNotes(d.slug));
      const changed = waits.length < held.live.length;
      held.live = waits;
      if (draft) draft.over = draft.over.slice(-1);
      if (changed) { noteLeft(); if (held.inFile) void store(); }
    }
    if (el?.isConnected === false) left(el); // it was taken away, and sent nothing
    if (held.live.length === 0 && !el) { clearInterval(look); look = undefined; }
  }
  function left(field: EventTarget) {
    if (field !== el) return;
    if (draft) {
      const late = typing.words === "waiting" && !composing && mayPersist();
      draft.left = true;
      if (!composing) { draft.text = el.value; draft.at = now(); }
      if (late) {
        draft.written = true;
        queueMicrotask(() => void store()); // Svelte can be taking the field off the page, and then no state may change
      }
      if (mayPersist()) noteLeft();
    }
    before = { el, text: el.value }; // Save takes the text, and the author types on
    el = draft = null;
    turn++; latest = 0;
    clearTimeout(soon);
    setTimeout(() => { if (!el) typing.words = null; }); // after the owner's own handler has made the edit
  }

  for (const name of ["focusin", "beforeinput"]) page.addEventListener(name, (e) => { const field = e.target as Field; if (field !== el) before = { el: field, text: field.value }; }, true);
  function type(field: Field) {
    const exhibit = deps.exhibit();
    // App's own field has no mark: the name of the item in view.
    const name = field.dataset?.draft ?? (field.classList?.contains("zone-name-edit") ? `item ${deps.item()} label` : null);
    look ??= setInterval(tend, LOOK);
    if (el && el !== field) left(el);
    if (name === null) {
      if (field.type === "search" || field.closest?.("[data-scratch]")) return; // no words of the library
      const library = deps.library();
      el = field; draft = null;
      // A field that gives its text at each key has given it by now, or it was left at once, as a checkbox is.
      setTimeout(() => { if (el === field && !draft) typing.words = deps.library() === library ? "unkept" : null; });
    } else if (exhibit) {
      if (el !== field || draft?.field !== name || draft.slug !== exhibit.slug) {
        const over = before?.el === field ? before.text : "";
        draft = held.live.find((d) => d.slug === exhibit.slug && d.field === name) ?? null;
        if (draft) { draft.left = false; draft.over.push(over); }
        else held.live.push(draft = { slug: exhibit.slug, item: exhibit.objects[0]?.id ?? "", field: name, over: [over], text: "", left: false, written: false });
        el = field;
      }
      wait();
    }
  }
  page.addEventListener("input", (e) => type(e.target as Field), true);
  page.addEventListener("focusout", (e) => { // no `change` comes when the text is as it was
    const field = e.target as Field;
    setTimeout(() => { if (field === el && field.ownerDocument.activeElement !== field) left(field); });
  }, true);
  page.addEventListener("compositionstart", () => { composing = true; clearTimeout(soon); }, true);
  page.addEventListener("compositionend", () => { composing = false; if (draft) wait(); }, true);
  if (typing.words === "unkept") {
    typing.words = null;
    if (typed && (typed as Field).ownerDocument?.activeElement === typed) type(typed as Field);
  }

  return {
    /** Its owner gets the text now. */
    left,
    /** After Undo or Redo. The store can be behind, or get the edit and not its Undo, and a start must then give back
     *  what was on the screen and not the words that were taken back. */
    follow(textOf) {
      const slug = deps.exhibit()?.slug;
      if (!mayPersist()) return;
      for (const d of held.live) {
        if (!d.left || d.slug !== slug) continue; // the author is in this field
        const text = textOf(d.field);
        if (text === undefined) continue;
        d.written = text !== null; // for a Redo, the text of a note that is gone stays in `held`
        if (text === null || text === d.text) continue;
        d.over.push(d.text);
        d.text = text; d.at = now();
      }
      if (held.live.length > 0) { noteLeft(); void store(); }
    },
    /** Another library is open: the old one's file went with it. */
    forget() {
      clearTimeout(soon);
      held.live = []; el = draft = null; turn++; latest = 0;
      noteLeft();
      typing.words = null;
    },
  };
}
