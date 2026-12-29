// Which keydown is which shortcut, for every handler (App, AvEditor, undo-wire). The list that the `?` help shows is
// shortcut-list.ts, and a key is written the same way in both. No DOM imports.
import { viewPrefs } from "./view-prefs.svelte.js";

/**
 * Does a keydown match a shortcut key descriptor? One matcher for every key in the registry, so handlers
 * and the cheat-sheet speak the same vocabulary. Single letters require NO modifier (so ⌘K ≠ K).
 * A person can turn the keys of one character off (ShortcutsHelp).
 */
export function matches(e: KeyboardEvent, keys: string): boolean {
  const k = e.key;
  if (keys.length === 1 && /[\w?[\]]/.test(keys) && viewPrefs.characterKeysOff) return false; // not ← and ⌫, which are no characters
  switch (keys) {
    case "⌘S": return (e.metaKey || e.ctrlKey) && k.toLowerCase() === "s";
    case "⌘K": return (e.metaKey || e.ctrlKey) && k.toLowerCase() === "k";
    case "⌘Z": return (e.metaKey || e.ctrlKey) && k.toLowerCase() === "z" && !e.shiftKey;
    case "⇧⌘Z": return (e.metaKey || e.ctrlKey) && k.toLowerCase() === "z" && e.shiftKey;
    case "⌘A": return (e.metaKey || e.ctrlKey) && k.toLowerCase() === "a";
    case "?": return k === "?";
    case "Esc": return k === "Escape";
    case "Space": return k === " " || k === "Spacebar";
    case "←": return k === "ArrowLeft";
    case "→": return k === "ArrowRight";
    case "⌫": return k === "Backspace" || k === "Delete";
    case "[": return k === "[";
    case "]": return k === "]";
    default: return keys.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && k.toLowerCase() === keys.toLowerCase();
  }
}

const WORD_MS = 700; // between two keys of one word, also for a slow hand
let lastLetter = -Infinity;
let word = false;
/** Shows every keydown to `inWord`. */
export function watchWords(page: Window): () => void {
  word = false;
  lastLetter = -Infinity;
  const see = (e: KeyboardEvent) => {
    if (typingInField(e)) { word = false; lastLetter = -Infinity; return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    word = e.timeStamp - lastLetter < WORD_MS && !e.repeat;
    if (/^[\p{L}\p{N}]$/u.test(e.key) || (word && (e.key.length === 1 || e.key === "Backspace"))) lastLetter = e.timeStamp;
  };
  page.addEventListener("keydown", see, true);
  return () => page.removeEventListener("keydown", see, true);
}
/** Is this key a part of a word that a person types where no field has the focus? Then it is no shortcut: "?" would open
 *  a window, and Backspace would delete a note. */
export const inWord = (e: KeyboardEvent): boolean => word && (e.key.length === 1 || e.key === "Backspace");

/** True when focus is in a text field — bare-letter shortcuts (N/I/B) must NOT fire while typing. */
export function typingInField(e: { target: EventTarget | null }): boolean {
  const t = e.target as HTMLElement | null;
  if (!t) return false;
  return t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable;
}

/** Fields without text: the browser has nothing to undo in them. */
const NO_TEXT = /^(checkbox|radio|range|color|file|button|submit|reset|image)$/;
/** Does this field have an undo of its own, for the words that are typed in it? A tick box and a list box have none, so
 *  Ctrl+Z is Archie's there. So does tldraw with tick boxes and sliders (useKeyboardShortcuts.ts, shouldSkipEvent). */
export function undoesItself(e: { target: EventTarget | null }): boolean {
  const t = e.target as HTMLInputElement | null;
  return typingInField(e) && t!.tagName !== "SELECT" && !(t!.tagName === "INPUT" && NO_TEXT.test(t!.type));
}
