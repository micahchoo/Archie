// A key that an input method uses does nothing in Archie. A person who writes Japanese, Chinese or Korean presses Enter
// to take a word, Escape to give it up, and the arrows and Tab to go through the words that are offered: Enter ended the
// edit of a name, and Escape closed the window with what was typed. The field itself still gets the key.
// Such a key has `isComposing`, or only the old `keyCode` 229, because the composition can end before the key that ends it:
// W3C UI Events, "Legacy Key Attributes", and MDN, "keydown events with IME".

/** Call once, before anything else listens to keys on this window. */
export function leaveComposingKeys(page: Window): void {
  page.addEventListener("keydown", (e) => { if (e.isComposing || e.keyCode === 229) e.stopImmediatePropagation(); }, true);
}
