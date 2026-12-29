// The Back button closes what lies on top of a page: a window, or on a touch screen a menu. A phone has no Escape key, and
// its Back is what people close a window with. A step in the history stands for each open layer: Back leaves that step, and
// the layer closes.
// A layer that closes by itself leaves its step, empty. The next layer or the next page takes it over, and Back passes over
// it. `history.go` could take it away, but at once it stops a reload that starts near it (Chromium), and later the page jumps to
// where it was scrolled. So when Archie is the first page of the tab, one Back does nothing after a window closed.
// One way for all browsers. CloseWatcher and `<dialog>` need no step, but only Chromium on Android gives them its Back.
// ADR-0024, amendment of 2026-12-29, says why.

export interface BackSteps {
  /** The page shows this address now: a new entry, or in the place of the present one. */
  commit(url: string, how: "push" | "replace"): void;
  /** A layer opened or closed. */
  changed(): void;
  /** For `popstate`. True: only layers were concerned, and the page stays. */
  arrived(): boolean;
}
/** `step`: how many layers can lie on this page. The entries of one page have the same `page`. */
interface Entry { url: string; page: string; step: number }

export function createBackSteps({ history, address, layers, closeTop }: {
  history: Pick<History, "state" | "pushState" | "replaceState" | "go">;
  /** What the address bar has. */
  address: () => string;
  layers: () => number;
  /** Close the one on top. It can refuse. */
  closeTop: () => void;
}): BackSteps {
  let at: Entry | null = null; // null before the first page
  let left = 0; // steps that Back has just left. A layer that refused gets its own again
  /** On the way to such a step. The browser gets there later, and until then nothing may be written. */
  let returning = false;
  let waiting: (() => void)[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  const put = (how: "push" | "replace", entry: Entry) => { at = entry; history[`${how}State`](entry, "", entry.url); };
  const read = (): Entry => {
    const s = history.state as Partial<Entry> | null;
    return { url: s?.url ?? address(), page: s?.page ?? "", step: s?.step ?? 0 };
  };

  /** A step for each layer that has none. */
  function settle(): void {
    clearTimeout(timer);
    if (returning || !at) return;
    const more = layers() - at.step, back = left;
    left = 0;
    if (more > 0 && more <= back) { returning = true; history.go(more); } // not a push: Chromium passes over what a page adds without a touch
    else for (let n = 0; n < more; n++) put("push", { ...at, step: at.step + 1 });
  }
  /** After what this act still closes. */
  const settleSoon = () => { clearTimeout(timer); timer = setTimeout(settle); };

  function commit(url: string, how: "push" | "replace"): void {
    if (returning) { waiting.push(() => commit(url, how)); return; }
    at ??= read();
    left = 0;
    if (how === "replace" && at.page) put("replace", { ...at, url });
    else put(at.step > 0 ? "replace" : how, { url, page: crypto.randomUUID(), step: 0 }); // the last step becomes the new page
    settleSoon();
  }

  return {
    commit,
    changed() { if (left === 0) settle(); },
    arrived() {
      const from = at;
      if (!from) return false;
      returning = false;
      at = read();
      if (!at.page) put("replace", { ...at, page: crypto.randomUUID() }); // a person typed this address
      const stays = at.page === from.page, open = layers();
      if (stays && at.url !== from.url) put("replace", { ...at, url: from.url });
      if (!stays && at.step > 0) { // an old step on another page: that page is below it
        history.go(-at.step);
        at = { ...from, step: 0 };
        return true;
      }
      if (stays && at.step < from.step) {
        if (open === 0) { history.go(-at.step - 1); return true; } // the step was empty
        left = from.step - at.step;
      }
      if (!stays || left > 0) for (let n = stays ? Math.max(1, open - at.step) : open; n > 0; n--) closeTop();
      const jobs = waiting;
      waiting = [];
      for (const job of jobs) job();
      settleSoon();
      return stays;
    },
  };
}
