// The page around a reader. The reader itself never touches the browser's address, history or title: in
// Archie's own app it owns all three, and in someone else's page it may own none of them.

import type { GestureHandling } from "./page-scroll.js";

/** One place the visitor was: an address in the grammar of route.ts, and what the reader keeps with it. */
export interface Place {
  /** `#/{slug}…`, or empty for the gallery. */
  hash: string;
  /** Written by exhibit-place.ts. Null when the reader did not put it there. */
  state: unknown;
}

export interface ReaderHost {
  /** The reader is the whole page. In a page that holds more, it must not take the page's keys, and its dialogs
   *  close off the reader and not the page. */
  readonly whole: boolean;
  /** The page lets nothing load from the network but what is in the library itself. */
  readonly offline?: boolean;
  /** The page shows the exhibits that are not listed, too. */
  readonly showUnlisted?: boolean;
  /** What the page asks of the wheel and one finger over a picture. */
  readonly gestureHandling?: GestureHandling;
  /** The place the visitor is at now. */
  read(): Place;
  /** One place further: Back returns from it. */
  push(place: Place): void;
  /** Another name for the place the visitor is at. */
  replace(place: Place): void;
  /** Like the browser's Back. The reader hears of it through `listen`. */
  back(): void;
  /** Calls `moved` when the place changed and the reader did not do it with `push` or `replace`. */
  listen(moved: () => void): () => void;
  /** The name of what is on the screen. */
  title(text: string): void;
  /** A link that opens the present place for anyone. The share panel copies it. Null when there is none, as for a page on a
   *  disk. What library is open is not for the host to know. */
  link(): string | null;
  /** What to do where there is no link here. */
  readonly noLink?: string;
  /** Whether that link works is not known. */
  readonly unsure?: boolean;
  /** The address that opens this place of the library for another tab, where the page's own address cannot. Null when
   *  there is none. A host whose page is the reader leaves this out: there each link is an address already. */
  elsewhere?(hash: string): string | null;
  /** How tall the view is that is on the screen, in px. Null for one that fills the height it gets, as a picture does. */
  size?(natural: number | null): void;
  /** Start again at the present place, with nothing left of the library that was open. */
  restart(): void;
}
