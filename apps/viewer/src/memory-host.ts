import { VIEWER_BASE } from "./published-base.js";
import type { Place, ReaderHost } from "./reader-host.js";

/**
 * A reader inside someone else's page: its places are its own, and the page's address, history and title stay
 * the page's. The browser's Back button leaves such a page, so the way back is the reader's own controls.
 *
 * `start` is the first address, with `?src=` for a library of its own. `restart` mounts the reader again on
 * this same host.
 */
export function memoryHost(start: string, restart: () => void): ReaderHost {
  const places: Place[] = [{ hash: start, state: null }];
  const listeners = new Set<() => void>();
  return {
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
    // The page cannot open this place from its own address, but Archie's can: the address names the library.
    link: () => VIEWER_BASE + places.at(-1)!.hash,
    restart,
  };
}
