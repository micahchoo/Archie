// The page around a reader. The reader itself never touches the browser's address, history or title: in
// Archie's own app it owns all three, and in someone else's page it may own none of them.

/** One place the visitor was: an address in the grammar of route.ts, and what the reader keeps with it. */
export interface Place {
  /** `#/{slug}…`, or empty for the gallery. */
  hash: string;
  /** Written by exhibit-place.ts. Null when the reader did not put it there. */
  state: unknown;
}

export interface ReaderHost {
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
  /** A link that opens the present place for anyone. The Cite panel copies it. */
  link(): string;
  /** Start again at the present place, with nothing left of the library that was open. */
  restart(): void;
}

/** Archie's own app: the reader is the page, and its place is the hash. So no server has to know the addresses. */
export function hashHost(): ReaderHost {
  return {
    read: () => ({ hash: location.hash, state: history.state }),
    push: ({ hash, state }) => history.pushState(state, "", hash || null),
    replace: ({ hash, state }) => history.replaceState(state, "", hash || null),
    back: () => history.back(),
    listen(moved) {
      window.addEventListener("hashchange", moved);
      return () => window.removeEventListener("hashchange", moved);
    },
    title(text) { document.title = text; },
    link: () => location.href,
    restart: () => location.reload(),
  };
}
