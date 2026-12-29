import type { ReaderHost } from "./reader-host.js";

/** The reader is the page, in Archie's own app and on a published site, and its place is the hash. So no server has to
 *  know the addresses. */
export function hashHost(): ReaderHost {
  // The place that the reader has heard of, or wrote itself. Two places can have one address: a screen that lies over
  // another (ViewerShell's chooser) is a step of its own for Back, but nothing to link to.
  const here = () => location.hash + JSON.stringify(history.state ?? null);
  let known = here();
  return {
    whole: true,
    read: () => ({ hash: location.hash, state: history.state }),
    push({ hash, state }) { history.pushState(state, "", hash || null); known = here(); },
    replace({ hash, state }) { history.replaceState(state, "", hash || null); known = here(); },
    back: () => history.back(),
    listen(moved) {
      // `hashchange` comes a moment after the change. An exhibit that finishes loading in that moment writes its own
      // address over the new one, and Back is lost. `popstate` comes with the change itself.
      const hear = () => {
        if (here() === known) return;
        known = here();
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
