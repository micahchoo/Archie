// @vitest-environment jsdom
// Who has Ctrl+Z: Archie, or the field that the person types in. With real elements, and no mouse.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { installUndoKeyboard } from "./undo-wire.js";

const undo = vi.fn(), redo = vi.fn();
let stop = () => {};
beforeEach(() => { vi.clearAllMocks(); stop = installUndoKeyboard({ undo, redo }); });
afterEach(() => stop());

/** Ctrl+Z, or with Shift, while this has the focus. */
function press(html: string, shiftKey = false): boolean {
  document.body.innerHTML = html;
  const at = document.body.firstElementChild as HTMLElement;
  at.focus();
  const e = new KeyboardEvent("keydown", { key: shiftKey ? "Z" : "z", ctrlKey: true, shiftKey, bubbles: true, cancelable: true });
  at.dispatchEvent(e);
  return e.defaultPrevented;
}

it.each([`<input type="checkbox">`, `<input type="radio">`, `<input type="range">`, `<input type="color">`, `<select><option>a</select>`, `<button>b</button>`])(
  "undoes the last change while the focus is on %s", (html) => {
    expect(press(html)).toBe(true);
    expect(undo).toHaveBeenCalledOnce();
    expect(press(html, true)).toBe(true);
    expect(redo).toHaveBeenCalledOnce();
  });
it.each([`<input>`, `<input type="text">`, `<input type="search">`, `<input type="url">`, `<input type="number">`, `<textarea></textarea>`])(
  "leaves the text that is typed in %s to the browser", (html) => {
    expect(press(html)).toBe(false);
    expect(undo).not.toHaveBeenCalled();
  });
