// Listens to the fields, and keeps the words of the one in use in the file of typing-draft.svelte.ts.
import type { ExhibitMeta, LibraryMeta } from "./store.js";
import { hasParkedNotes } from "./parked-notes.js";
import { mayPersist, othersFailed, saveStatus } from "./save-queue.svelte.js";
import { held, store, typing, TYPING_QUEUE, type Live } from "./typing-draft.svelte.js";

const PAUSE = 500, AT_MOST = 2000, LOOK = 250;

export interface DraftDeps {
  /** The exhibit whose fields are on screen, or null for an example, which keeps nothing. */
  exhibit: () => ExhibitMeta | null | undefined;
  /** The item whose name is on screen. */
  item: () => string;
  library: () => LibraryMeta;
  /** The store has every edit. */
  stored: () => boolean;
}
type Field = HTMLElement & { value: string; type?: string };

export function keepDrafts(page: EventTarget, deps: DraftDeps): { left(field: EventTarget): void; forget(): void } {
  let el: Field | null = null, draft: Live | null = null; // the field that was typed in, and its draft if it has one
  let before: { el: Field; text: string } | null = null;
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
    draft.text = el.value;
    draft.written = true;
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
      if (changed && held.inFile) void store();
    }
    if (el?.isConnected === false) left(el); // it was taken away, and sent nothing
    if (held.live.length === 0 && !el) { clearInterval(look); look = undefined; }
  }
  function left(field: EventTarget) {
    if (field !== el) return;
    if (draft) {
      if (typing.words === "waiting" && !composing) keep();
      draft.left = true;
    }
    before = { el, text: el.value }; // Save takes the text, and the author types on
    el = draft = null;
    turn++; latest = 0;
    clearTimeout(soon);
    setTimeout(() => { if (!el) typing.words = null; }); // after the owner's own handler has made the edit
  }

  for (const type of ["focusin", "beforeinput"]) page.addEventListener(type, (e) => { const field = e.target as Field; if (field !== el) before = { el: field, text: field.value }; }, true);
  page.addEventListener("input", (e) => {
    const field = e.target as Field, exhibit = deps.exhibit();
    // App's own field has no mark: the name of the item in view.
    const name = field.dataset?.draft ?? (field.classList?.contains("zone-name-edit") ? `item ${deps.item()} label` : null);
    look ??= setInterval(tend, LOOK);
    if (el && el !== field) left(el);
    if (name === null) {
      if (field.type === "search" || field.closest?.("[data-scratch]")) return; // no words of the library
      const library = deps.library();
      el = field; draft = null;
      // A field that gives its text at each key has given it by now, or it was left at once, as a checkbox is.
      setTimeout(() => { if (el === field && !draft && deps.library() === library) typing.words = "unkept"; });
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
  }, true);
  page.addEventListener("compositionstart", () => { composing = true; clearTimeout(soon); }, true);
  page.addEventListener("compositionend", () => { composing = false; if (draft) wait(); }, true);

  return {
    /** Its owner gets the text now. */
    left,
    /** Another library is open: the old one's file went with it. */
    forget() {
      clearTimeout(soon);
      held.live = []; el = draft = null; turn++; latest = 0;
      typing.words = null;
    },
  };
}
