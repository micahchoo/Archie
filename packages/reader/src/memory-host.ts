import type { Place, ReaderHost } from "./reader-host.js";

/**
 * A reader inside someone else's page: its places are its own, and the page's address, history and title stay
 * the page's. The browser's Back button leaves such a page, so the way back is the reader's own controls.
 *
 * `start` is the first address, with `?src=` for a library of its own. `restart` mounts the reader again on
 * this same host. The page cannot open a place from its own address, so `viewer` is that of a page that can: the
 * place's hash comes after it.
 */
export function memoryHost(start: string, restart: () => void, viewer: string): ReaderHost {
  const places: Place[] = [{ hash: start, state: null }];
  const listeners = new Set<() => void>();
  return {
    whole: false,
    read: () => places.at(-1)!,
    push: (place) => { places.push(place); },
    replace: (place) => { places[places.length - 1] = place; },
    back() {
      if (places.length < 2) return;
      places.pop();
      // Later, as in a browser: the caller finishes first.
      queueMicrotask(() => { for (const moved of listeners) moved(); });
    },
    listen(moved) {
      listeners.add(moved);
      return () => { listeners.delete(moved); };
    },
    title() {},
    link: () => viewer + places.at(-1)!.hash,
    restart,
  };
}
