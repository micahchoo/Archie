/** Keys are named here as on a Mac, with ⌘. This gives the name that is on the keyboard of the person who reads it:
 *  "⇧⌘Z" is "Ctrl+Shift+Z" on Windows and Linux. The handlers take both keys everywhere. */
export function shownKeys(keys: string, platform: string = typeof navigator === "undefined" ? "" : navigator.platform): string {
  if (/^(Mac|iP)/.test(platform)) return keys;
  return keys.replace("⇧⌘", "Ctrl+Shift+").replace("⌘", "Ctrl+").replace("⌫", "Backspace");
}
