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
  // Dealt with here, and nothing typed in them since. A `change` for the same text is still to come: from the
  // browser, or from an editable element that a browser blurs as it takes it off the page. The owner has the
  // text, or is gone.
  const settled = new WeakSet<EventTarget>();
  // Captured, so that this is known before the field's own handler runs, which may move the cursor itself.
  page.addEventListener("input", (e) => { field = e.target; settled.delete(e.target!); }, true);
  page.addEventListener("change", (e) => {
    if (settled.has(e.target!)) e.stopImmediatePropagation();
    else field = null;
  }, true);
  function take(give: boolean) {
    const from = field;
    if (!from) return;
    field = null;
    if (give) from.dispatchEvent(new Event("change", { bubbles: true }));
    settled.add(from);
  }
  return { commit: () => take(true), forget: () => take(false) };
}
