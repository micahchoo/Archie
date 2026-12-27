// The text in a field that the author has not left yet. Notes, sections and names take their text on `change`,
// which the browser sends only when the field loses the focus: one edit per visit, not one per key. The fields
// find their note, item or exhibit through the cursor, so when the cursor moves first, that `change` comes too
// late. The text is then lost, or lands on whatever the cursor names by then. So whoever moves the cursor, or
// closes the page, asks for the text first. Prior art: the closing page did this alone (App's parkPending).

export interface TypedText {
  /** Give the text of the field to its owner now. The field keeps the focus, so an author can type on. */
  commit(): void;
  /** Drop it: its owner is gone, and what is in its place must not get the text. */
  forget(): void;
}

export function createTypedText(page: EventTarget): TypedText {
  let field: EventTarget | null = null; // typed in, and its text not given yet
  let done: EventTarget | null = null; // dealt with here: the browser's own `change` for the same text is still to come
  // Captured, so that this is known before the field's own handler runs, which may move the cursor itself.
  page.addEventListener("input", (e) => { field = e.target; done = null; }, true);
  page.addEventListener("change", (e) => {
    if (e.isTrusted && e.target === done) e.stopImmediatePropagation(); // the owner has it, or is gone
    field = null;
    if (e.isTrusted) done = null;
  }, true);
  function take(): EventTarget | null {
    const from = field;
    if (from) { field = null; done = from; }
    return from;
  }
  return {
    commit() { take()?.dispatchEvent(new Event("change", { bubbles: true })); },
    forget() { take(); },
  };
}
