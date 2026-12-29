// How the open page moves an exhibit or items. It loads at the first move (moves.svelte.ts), and the store's part of it,
// move-content.ts, only when nothing is in the way. The Undo of a move is made of the same two parts, so it needs no network.
import { copyEnds, shortWait, stillCopying, type Wait } from "./copy-wait.js";
import { addressesInStore } from "./exhibit-addresses.js";
import { hiddenFileNames, namedAfterHidden, stillNamed } from "./hidden-items.js";
import { NotStoredError, signalLibraryChanged } from "./library-meta.svelte.js";
import type { Moved, OpenLibrary } from "./move-content.js";
import { tellFolder, type MovesDeps } from "./moves.svelte.js";
import { movedItemsMessage, type ItemPlace } from "./removal.js";
import { ReadOnlyTabError } from "./save-queue.svelte.js";
import { addressRefusal } from "./slug.js";
import type { ExhibitMeta } from "./store.js";
import type { Act } from "./undo-line.svelte.js";

/** What of the moves the page knows from its start. */
export interface MovesOfPage {
  running: boolean;
  /** The addresses that changed in this visit. */
  went: Map<string, string>;
}

export function moveActs(deps: MovesDeps, page: MovesOfPage) {
  const { went } = page;
  const exhibits = () => deps.lib.meta.exhibits;
  const exhibitAt = (slug: string) => exhibits().find((e) => e.slug === slug);

  function whyNot(): string | null {
    const state = deps.state(), { readOnly, importing } = state;
    if (page.running) return "Archie is still moving something. Wait until it is finished, then try again.";
    if (readOnly) return "This tab is read-only, so it can't move anything.";
    if (importing) return "An import is not finished yet. Wait until it ends, then try again.";
    return stillCopying(state);
  }
  /** `whyNot`, after the wait for a copy that is being made. */
  async function whyNotAfter(wait: Wait): Promise<string | null> {
    return await copyEnds(deps.state, wait) ? whyNot() : stillCopying(deps.state()) ?? "You stopped it, so nothing was moved.";
  }

  /** The page takes nothing while its parts are at two places. A shortcut listens on the window, so `inert` is not enough. */
  function hold(): () => void {
    const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
    window.addEventListener("keydown", stop, true);
    document.body.inert = true;
    return () => { window.removeEventListener("keydown", stop, true); document.body.inert = false; };
  }

  /** Resolves to why nothing moved, for the person, or to what did. */
  async function run(move: (parts: typeof import("./move-content.js"), library: OpenLibrary) => Promise<Moved>, wait: Wait): Promise<Moved | string> {
    const why = await whyNotAfter(wait);
    if (why !== null) return why;
    page.running = true;
    const release = hold(), resume = deps.pause();
    let closed = false, unsaved = false;
    const library: OpenLibrary = {
      author: deps.author,
      now: () => deps.lib.meta,
      close: async () => {
        if (!(await deps.store())) return false;
        deps.forget();
        return closed = true;
      },
      show: (meta, stored) => {
        const renamed = new Map(exhibits().flatMap((e) => {
          const now = meta.exhibits.find((n) => n.id === e.id);
          return now && now.slug !== e.slug ? [[e.slug, now.slug] as const] : [];
        }));
        for (const [from, to] of renamed) went.set(from, to);
        deps.lib.setMeta(meta);
        unsaved ||= !stored;
        deps.follow(renamed);
      },
    };
    let parts: typeof import("./move-content.js") | null = null;
    try {
      parts = await import("./move-content.js").catch(() => null);
      if (!parts) return "A part of Archie did not load. Reload the page, then try again.";
      const moved = await move(parts, library);
      tellFolder(deps.folder(), moved);
      return moved;
    } catch (e) {
      console.error("[move] nothing moved", e);
      if (e instanceof ReadOnlyTabError || (parts && e instanceof parts.CannotMoveError)) return e.message;
      return closed ? "Something went wrong, so nothing was moved. Reload the page, then try again." : "Your last changes are not stored yet, so nothing was moved. Wait a moment, then try again.";
    } finally {
      if (closed) {
        if (unsaved) await deps.lib.persist();
        else if (!deps.lib.unsaved) deps.lib.setMeta({ ...deps.lib.meta }); // what is known of an import has its new address only now
        void deps.folder().autosaveToFolder();
        signalLibraryChanged();
        await deps.reopen().catch((e: unknown) => console.error("[move] the page could not be read again", e));
      }
      resume();
      release();
      page.running = false;
    }
  }

  /** `after`: what else goes back. */
  function offer(moved: Moved, message: string, items: readonly ItemPlace[], after: () => Promise<void> = async () => {}): void {
    const { moves } = moved.back, ids = new Map(moves.map((m) => [m.from.slug, exhibitAt(m.from.slug)?.id]));
    const isThere = () => moves.every(({ from, to }) => {
      const e = exhibitAt(from.slug);
      return e !== undefined && e.id === ids.get(from.slug) && (from.objectId === undefined || (e.objects.some((o) => o.id === from.objectId) && exhibitAt(to.slug) !== undefined));
    });
    const act: Act = {
      message: () => (isThere() ? message : null),
      undo: async () => {
        const moving = "Archie is moving everything back…";
        deps.tell(moving, true);
        const back = await run((parts, library) => parts.moveBack(moved, library), shortWait((why) => deps.tell(why ?? moving, true)));
        if (typeof back === "string") {
          deps.tell(back, false);
          deps.offer(act, true);
          return false;
        }
        await after();
        deps.tell(null, true);
        deps.show(items);
        return true;
      },
    };
    deps.offer(act, false);
  }

  return {
    /** Give an exhibit another address. Resolves to null, or to why it has the old one still. */
    async rename(slug: string, to: string, wait: Wait): Promise<string | null> {
      const why = await whyNotAfter(wait);
      if (why !== null) return why;
      const [isStored, isInFolder] = await Promise.all([addressesInStore(to).catch(() => null), deps.folder().namesInFolder()]);
      if (!isStored) return "The address was not changed, because Archie couldn't read what is stored here. Reload the page, then try again.";
      const refused = addressRefusal(to, slug, exhibits(), (s) => isStored(s) || isInFolder(s));
      if (refused !== null || to === slug) return refused;
      const moved = await run((parts, library) => parts.moveContent([{ from: { slug }, to: { slug: to } }], library), wait);
      if (typeof moved === "string") return moved;
      offer(moved, `Changed the address of “${exhibitAt(to)!.title}” from “${slug}” to “${to}”.`, []);
      return null;
    },

    /** Move items to an exhibit that is there, or to a new one. Resolves to null, or to why they are where they were. */
    async moveItems(places: readonly ItemPlace[], to: { slug: string } | { title: string }, wait: Wait): Promise<string | null> {
      const why = await whyNotAfter(wait);
      if (why !== null) return why;
      // In the order of the library, whatever the order in which they were chosen.
      const chosen = exhibits().map((e) => ({ slug: e.slug, objects: e.objects.filter((o) => places.some((p) => p.slug === e.slug && p.objectId === o.id)) })).filter((e) => e.objects.length > 0);
      const items = chosen.flatMap((e) => e.objects.map((o) => ({ slug: e.slug, objectId: o.id, label: o.label })));
      let slug: string, made: string | null = null;
      if ("slug" in to) ({ slug } = to);
      else {
        try { slug = await deps.create(to.title); } catch (e) {
          if (e instanceof NotStoredError) return e.message;
          throw e;
        }
        made = contentOf(exhibitAt(slug)!);
      }
      /** The new exhibit goes with the act that made it, but not when it got something else since. */
      const takeAway = async () => {
        const e = made === null ? undefined : exhibitAt(slug);
        if (e && contentOf(e) === made) await deps.remove(slug);
      };
      const moved = await run((parts, library) => parts.moveContent(items.map(({ slug: from, objectId }) => ({ from: { slug: from, objectId }, to: { slug } })), library), wait);
      if (typeof moved === "string") { await takeAway(); return moved; }
      const names = hiddenFileNames(chosen), named = chosen.flatMap((e) => namedAfterHidden(exhibitAt(e.slug)!, names) ?? [])[0];
      offer(moved, `${movedItemsMessage(items.map((o) => o.label), exhibitAt(slug)!.title)}${named ? ` ${stillNamed(named)}` : ""}`, items, takeAway);
      return null;
    },
  };
}
/** Without its date, which an edit that was taken back moves too. */
const contentOf = (e: ExhibitMeta): string => JSON.stringify({ ...e, changedAt: undefined, sectionsFrom: undefined });
