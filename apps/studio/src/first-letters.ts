// The letters that are typed between the end of a drawing and the field of its note. The drawing layer reports the shape
// a moment after the hand lets go, and the form opens then: 0.1 s, or half a second on a slow computer. Without this,
// a person who draws and types at once loses the start of the note.
import { typingInField } from "./shortcuts.js";

const WAIT_MS = 1500; // a press that drew nothing opens no note

export function catchFirstLetters(page: Window, isDrawing: () => boolean) {
  let letters = "", until = 0;
  let onPicture = false; // the drag began there. A press on a button is followed by a shortcut, perhaps
  const pressed = (e: PointerEvent) => { onPicture = !!(e.target as Element | null)?.closest?.(".canvas-plate"); };
  const drawn = () => { if (onPicture && isDrawing()) { letters = ""; until = performance.now() + WAIT_MS; } };
  const key = (e: KeyboardEvent) => {
    if (performance.now() > until || e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || e.isComposing || typingInField(e) || (e.key === " " && !letters)) return;
    letters += e.key;
    e.preventDefault();
    e.stopImmediatePropagation(); // it is a word, and no shortcut
  };
  page.addEventListener("pointerdown", pressed, true);
  page.addEventListener("pointerup", drawn, true);
  page.addEventListener("keydown", key, true);
  return {
    /** The field has the focus: it gets what was typed for it. */
    give(field: HTMLTextAreaElement): void {
      const text = letters;
      letters = ""; until = 0;
      if (!text) return;
      field.setRangeText(text, field.selectionStart, field.selectionEnd, "end");
      field.dispatchEvent(new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" }));
    },
    stop(): void {
      page.removeEventListener("pointerdown", pressed, true);
      page.removeEventListener("pointerup", drawn, true);
      page.removeEventListener("keydown", key, true);
    },
  };
}
