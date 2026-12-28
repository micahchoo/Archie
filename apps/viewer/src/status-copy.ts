// The words that more than one part of the page says while it opens. One wait shows one line, although the
// page, the shell and the exhibit each show it in turn.
export const OPENING_LIBRARY = "Opening the library…";
export const OPENING_EXHIBIT = "Opening the exhibit…";
export const EXHIBIT_FAILED = "This exhibit couldn’t be opened. Reload to try again.";
export const LIBRARY_FAILED = "This library couldn’t be opened. Reload to try again.";
/** A browser that failed to load a file of code answers the same until the page is new. */
export const RELOAD = { label: "Reload", run: () => location.reload() };
