// The text in a field that the author has not left yet. Notes, sections and names take their text on `change`,
// which the browser sends only when the field loses the focus: one edit per visit, not one per key. The fields
// find their note, item or exhibit through the cursor, so when the cursor moves first, that `change` comes too
// late. The text is then lost, or lands on whatever the cursor names by then. So whoever moves the cursor, or
// closes the page, asks for the text first. Prior art: the closing page did this alone (App's parkPending).

import { typing } from "./typing-draft.svelte.js";
import type { DraftDeps, keepDrafts, TextOf } from "./typing-keep.js";

export interface TypedText {
  /** Give the text of the field to its owner now. The field keeps the focus, so an author can type on. */
  commit(): void;
  /** After Undo or Redo: what is kept of the fields that were left becomes what they have now. */
  follow(textOf: TextOf): void;
  /** Drop it: its owner is gone, and what is in its place must not get the text. */
  forget(): void;
  /** The message about words of the last visit that have no place now, or null. */
  readonly Notice: typeof typing.Notice;
}

/** With `drafts`, the text is also kept on this device while it is typed (typing-keep.ts, which loads while the
 *  library is read: it is not in the startup bundle). */
export function createTypedText(page: EventTarget, drafts?: DraftDeps): TypedText {
  let kept: ReturnType<typeof keepDrafts> | undefined;
  let before: { el: EventTarget; text: string } | null = null; // the field that got the focus, for the listener that is still to come
  if (drafts) void import("./typing-keep.js").then((m) => { kept = m.keepDrafts(page, drafts, before, field); }, (e: unknown) => console.error("[typing] words in a field are not kept in this visit", e));
  let field: EventTarget | null = null; // typed in, and its text not given yet
  // Dealt with here, and nothing typed in them since. A `change` for the same text is still to come: from the
  // browser, or from an editable element that a browser blurs as it takes it off the page. The owner has the
  // text, or is gone.
  const settled = new WeakSet<EventTarget>();
  // Gave its text in this visit. The browser compares with the text at the start of the visit, so an author who then
  // types it back to that text gets no `change`, and the owner would keep the words that were deleted.
  const given = new WeakSet<EventTarget>();
  // Captured, so that this is known before the field's own handler runs, which may move the cursor itself.
  page.addEventListener("input", (e) => {
    field = e.target; settled.delete(e.target!);
    if (drafts && !kept) typing.words = "unkept"; // and that is all that is known until it is here
  }, true);
  for (const type of ["focusin", "change"]) page.addEventListener(type, (e) => { if (!kept) before = { el: e.target!, text: (e.target as HTMLInputElement).value }; }, true);
  for (const type of ["change", "focusout"]) page.addEventListener(type, () => { if (drafts && !kept) typing.words = null; }, true);
  page.addEventListener("change", (e) => {
    if (settled.has(e.target!)) e.stopImmediatePropagation();
    else { field = null; given.delete(e.target!); kept?.left(e.target!); }
  }, true);
  page.addEventListener("focusout", (e) => { // after the browser's own `change`, if there is one
    if (field === e.target && given.has(e.target!)) take(true);
    given.delete(e.target!);
  }, true);
  function take(give: boolean) {
    const from = field;
    if (!from) return;
    field = null;
    if (give) from.dispatchEvent(new Event("change", { bubbles: true }));
    settled.add(from); given.add(from);
  }
  return { commit: () => take(true), follow: (textOf) => kept?.follow(textOf), forget: () => { kept?.forget(); take(false); }, get Notice() { return typing.Notice; } };
}
