// Keys that a browser has and the web view of the desktop app has not: print, and one page back or forward.

/** For each page of the desktop app, once. */
export function desktopKeys(page: Window): void {
  const mac = /Mac/.test(page.navigator.platform);
  page.addEventListener("keydown", (e) => {
    const prints = (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "p";
    // On a Mac, Option with an arrow goes by a word in a field.
    const goes = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !(mac && (e.target as Element).closest?.("input, textarea, [contenteditable]"))
      ? { ArrowLeft: -1, ArrowRight: 1 }[e.key] : undefined;
    if (!prints && !goes) return;
    // Whoever takes the key has it: a narrative first gets its pictures, and prints itself. Captured, because an open
    // window can keep a key from the page.
    page.setTimeout(() => {
      if (e.defaultPrevented) return;
      if (prints) page.print(); else page.history.go(goes);
    });
  }, true);
}
