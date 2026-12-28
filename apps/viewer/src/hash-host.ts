import type { ReaderHost } from "@render/reader/host";

/** Archie's own app: the reader is the page, and its place is the hash. So no server has to know the addresses. */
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
