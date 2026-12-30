// The act "add a library to mine" as the open page makes it (ADR-0032): what stops it, what is closed before and opened
// after, and its one Undo. The store is join-store.ts. All of it loads when a person asks for it.
import { restart } from "./ask-before-close.js";
import { rememberCameFrom } from "./came-from-file.js";
import { copyEnds, shortWait, stillCopying, type Wait } from "./copy-wait.js";
import { CannotJoinError, ChangedSinceError, UnfinishedJoinError, isAsJoined, joinLibrary, previewJoin, undoJoin, type Incoming, type Joined } from "./join-store.js";
import { joinedMessage, overMessage } from "./join-question.js";
import type { JoinPlan } from "./library-join.js";
import { signalLibraryChanged } from "./library-meta.svelte.js";
import type { OpenLibrary } from "./move-content.js";
import { tellFolder, type MovesDeps } from "./moves.svelte.js";
import { openLibraryId } from "./open-library.js";
import { ReadOnlyTabError, refusedLine } from "./save-queue.svelte.js";
import type { EndedMove } from "./stopped-move.js";
import type { Act } from "./undo-line.svelte.js";

export type { Incoming };
export interface JoinDeps extends MovesDeps {
  /** Save a working copy of this library as a file, and link nothing to it. Resolves to its name, or null: the person said no. */
  saveCopy(): Promise<string | null>;
  /** Say it, until the author closes it. */
  tellUntilClosed(message: string): void;
}
const NOT_STORED = "Your last changes are not stored yet, so nothing was changed. Wait a moment, then try again.";

export function createJoin(deps: JoinDeps) {
  function whyNot(): string | null {
    const state = deps.state(), { readOnly, importing } = state;
    if (readOnly) return refusedLine();
    if (importing) return "An import is not finished yet. Wait until it ends, then try again.";
    return stillCopying(state);
  }
  /** `whyNot`, after the wait for a copy that is being made. */
  async function whyNotAfter(wait: Wait): Promise<string | null> {
    return await copyEnds(deps.state, wait) ? whyNot() : stillCopying(deps.state()) ?? "You stopped it, so nothing was changed.";
  }
  const messageOf = (e: unknown): string => {
    console.error("[join] the library is as it was", e);
    return e instanceof CannotJoinError || e instanceof ReadOnlyTabError ? e.message : "Something went wrong, so nothing was changed. Reload the page, then try again.";
  };

  /** Rejects when nothing changed. The page takes nothing until then, as in moves.svelte.ts. */
  async function run<T extends EndedMove>(act: (library: OpenLibrary) => Promise<T>, wait: Wait): Promise<T> {
    const why = await whyNotAfter(wait);
    if (why !== null) throw new CannotJoinError(why);
    const stop = (e: Event) => { e.preventDefault(); e.stopImmediatePropagation(); };
    window.addEventListener("keydown", stop, true);
    document.body.inert = true;
    const resume = deps.pause();
    let closed = false;
    try {
      const done = await act({
        author: deps.author,
        now: () => deps.lib.meta,
        close: async () => {
          if (!(await deps.store())) return false;
          deps.forget();
          return closed = true;
        },
        show: (meta) => deps.lib.setMeta(meta),
      });
      tellFolder(deps.folder(), done);
      return done;
    } catch (e) {
      if (!(e instanceof UnfinishedJoinError)) throw e;
      console.error("[join] the next start ends it", e); // nothing may be stored from here
      restart();
      return await new Promise<never>(() => {});
    } finally {
      if (closed) {
        void deps.folder().autosaveToFolder();
        signalLibraryChanged();
        await deps.reopen().catch((e: unknown) => console.error("[join] the page could not be read again", e));
      }
      resume();
      window.removeEventListener("keydown", stop, true);
      document.body.inert = false;
    }
  }

  function offer(joined: Joined, name: string, copy: string | null): void {
    const message = joinedMessage(joined.plan, name, (slug) => deps.lib.meta.exhibits.find((e) => e.slug === slug)?.title || "Untitled exhibit"), library = openLibraryId(), noted = deps.lib.noteChanges;
    const asJoined = () => deps.lib.noteChanges === noted && isAsJoined(deps.lib.meta, joined);
    let over = $state(false), undoing = $state(false);
    const end = () => { if (over) return; over = true; stop(); deps.tellUntilClosed(overMessage(name, copy)); };
    // Somebody sees that a join was wrong when they work on. So the end of its Undo is told, and does not only happen.
    const stop = $effect.root(() => {
      $effect(() => {
        if (undoing || asJoined()) return;
        queueMicrotask(openLibraryId() === library ? end : stop);
      });
    });
    const act: Act = {
      message: () => (over || !asJoined() ? null : message),
      undo: async () => {
        undoing = true;
        const taking = "Archie is taking the other library out again…";
        deps.tell(taking, true);
        try {
          await run((open) => undoJoin(joined, open), shortWait((why) => deps.tell(why ?? taking, true)));
          stop();
          deps.tell(null, true);
          return true;
        } catch (e) {
          if (e instanceof ChangedSinceError) { end(); return true; } // it is over, so the act goes
          deps.tell(messageOf(e), false);
          deps.offer(act, true);
          undoing = false;
          return false;
        }
      },
    };
    deps.offer(act, false);
  }

  return {
    /** What would happen, or why it can't. Everything on the screen is stored first. This and `add` wait for a copy of the
     *  library that is being made. */
    async preview(incoming: Incoming, wait: Wait): Promise<JoinPlan | string> {
      const why = await whyNotAfter(wait);
      if (why !== null) return why;
      try {
        if (!(await deps.store())) return NOT_STORED;
        return await previewJoin(incoming, deps.lib.meta, deps.author, await deps.folder().namesInFolder());
      } catch (e) { return messageOf(e); }
    },
    saveCopy: () => deps.saveCopy(),
    /** Resolves to null, or to why the library is as it was. `copy`: the file that it was saved in before. `take`: the details that come in place of one's own. */
    async add(incoming: Incoming, name: string, copy: string | null, take: ReadonlySet<string>, wait: Wait): Promise<string | null> {
      try {
        const inFolder = await deps.folder().namesInFolder();
        const joined = await run(async (library) => {
          const done = await joinLibrary(incoming, library, inFolder, take);
          rememberCameFrom(done.plan.came, name);
          return done;
        }, wait), n = joined.missing.length;
        offer(joined, name, copy);
        if (n > 0) deps.tell(`${n === 1 ? "1 media file" : `${n} media files`} in “${name}” couldn't be read and ${n === 1 ? "is" : "are"} missing here. To try again, undo this, then add it again.`, false);
        return null;
      } catch (e) { return messageOf(e); }
    },
  };
}
