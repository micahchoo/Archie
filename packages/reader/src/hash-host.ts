import type { ReaderHost } from "./reader-host.js";

/** The reader is the page, in Archie's own app and on a published site, and its place is the hash. So no server has to
 *  know the addresses. */
export function hashHost(): ReaderHost {
  let known = location.hash; // the address that the reader has heard of, or wrote itself
  return {
    whole: true,
    read: () => ({ hash: location.hash, state: history.state }),
    push({ hash, state }) { history.pushState(state, "", hash || null); known = location.hash; },
    replace({ hash, state }) { history.replaceState(state, "", hash || null); known = location.hash; },
    back: () => history.back(),
    listen(moved) {
      // `hashchange` comes a moment after the change. An exhibit that finishes loading in that moment writes its own
      // address over the new one, and Back is lost. `popstate` comes with the change itself.
      const hear = () => {
        if (location.hash === known) return;
        known = location.hash;
        moved();
      };
      const events = ["popstate", "hashchange"] as const;
      for (const type of events) window.addEventListener(type, hear);
      return () => { for (const type of events) window.removeEventListener(type, hear); };
    },
    title(text) { document.title = text; },
    link: () => location.href,
    restart: () => location.reload(),
  };
}
