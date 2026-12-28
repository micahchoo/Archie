import type { ReaderHost } from "./reader-host.js";

/** The reader is the page, in Archie's own app and on a published site, and its place is the hash. So no server has to
 *  know the addresses. */
export function hashHost(): ReaderHost {
  return {
    whole: true,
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
