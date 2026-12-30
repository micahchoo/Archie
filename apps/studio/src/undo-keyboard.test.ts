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
const fields = [`<input>`, `<input type="text">`, `<input type="search">`, `<input type="url">`, `<input type="number">`, `<textarea></textarea>`];
/** What the browser does when a person types, or when it takes that back. */
function type(value: string, inputType = "insertText") {
  const field = document.activeElement as HTMLInputElement;
  field.value = value;
  field.dispatchEvent(new InputEvent("input", { inputType, bubbles: true }));
}
function key(shiftKey = false): boolean {
  const e = new KeyboardEvent("keydown", { key: shiftKey ? "Z" : "z", ctrlKey: true, shiftKey, bubbles: true, cancelable: true });
  document.activeElement!.dispatchEvent(e);
  return e.defaultPrevented;
}
const come = (html: string) => { document.body.innerHTML = html; (document.body.firstElementChild as HTMLElement).focus(); };

it.each(fields)("leaves the text that is typed in %s to the browser, and stops where that began", (html) => {
  come(html);
  type("7");
  expect(key()).toBe(false);
  type("", "historyUndo");
  expect(undo).not.toHaveBeenCalled();
  expect(key(true)).toBe(false); // the browser has the words, to put them back
  expect(redo).not.toHaveBeenCalled();
  expect(key()).toBe(true); // the browser would go on in another field, unseen
  expect(undo).not.toHaveBeenCalled(); // and the person means the words
});
it("has the last change in a field where nobody typed since it got the focus", () => {
  come("<textarea>Words of before</textarea>");
  expect(key()).toBe(true);
  expect(undo).toHaveBeenCalledOnce();
});
it("does not reach behind a window from a field in it", () => {
  document.body.innerHTML = `<div role="dialog" aria-modal="true"><input></div>`;
  document.querySelector("input")!.focus();
  key();
  expect(undo).not.toHaveBeenCalled();
});
it("lets the browser take nothing back outside a field, also when there is no last change", () => {
  stop();
  stop = installUndoKeyboard({ undo, redo, enabled: () => false });
  expect(press("<button>b</button>")).toBe(true);
  expect(undo).not.toHaveBeenCalled();
});
