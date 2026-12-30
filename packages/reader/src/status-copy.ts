// The words that more than one part of the page says while it opens. One wait shows one line, although the
// page, the shell and the exhibit each show it in turn.
export const OPENING_LIBRARY = "Opening the library…";
export const OPENING_EXHIBIT = "Opening the exhibit…";
export const EXHIBIT_FAILED = "This exhibit couldn’t be opened. Reload to try again.";
/** With `offline` the reader asks no server, also when there is a network: a library that is one .html file opens so. */
export const notInFile = (what: "map" | "image" | "recording"): string =>
  `This ${what} is not in this file. It is on the internet, and this page loads nothing from there. Ask the author for a link.`;
export const LIBRARY_FAILED = "This library couldn’t be opened. Reload to try again.";

/** In the share panel, where there is no link. */
export const SEND_THE_FILE = "To pass this on, send the file itself.";
export const ONLY_YOURS = "Only you can see this. To give it to somebody, use Export… or Publish in Studio.";
