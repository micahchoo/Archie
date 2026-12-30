// Turning a picture (turn-picture.ts) loads at the first turn, or at a start that has one to finish.
import type { FsDirectory } from "@render/core";
import { readRecord } from "./act-record.js";
import { mayPersist } from "./save-queue.svelte.js";
import { endingPart, readMoving, stored } from "./stopped-move.js";
import type { PictureTurns, TurnHereDeps } from "./turn-picture.js";

/** What the turns of a page leave for the next start. */
export const TURNING_FILE = "turning.json";

/** For the person, when a start cannot end a turn. */
export const TURN_STUCK = "Archie was closed while it turned a picture, and it couldn't store the rest of that. Your library was not opened, because notes would stand in the wrong place. Nothing is lost. Free some space on this device, then reload to try again.";

/** The turns in the file that have not ended. One that is torn was not complete, so nothing of its turn was stored. */
export async function openTurns(project: FsDirectory): Promise<{ slug: string; id: string }[]> {
  const all = await readRecord<{ slug: string; id: string; done?: true }[]>(project, TURNING_FILE);
  return Array.isArray(all) ? all.filter((t) => !t.done) : [];
}

/** At a start, in the tab that may write, before the library opens: have the part that `finish` needs. Rejects with
 *  EndingNotHereError when it does not load. */
export async function fetchTurnsEnd(): Promise<void> {
  if (!mayPersist()) return;
  const project = await stored();
  if (project && await readRecord(project, TURNING_FILE) !== null) await endingPart(import("./turn-picture.js"));
}

/** Is a move, or a turn of a picture, still in the middle, also after `finishMoves`? What changes every note of the library must wait
 *  then: a half of them can be at another address. When it cannot be known, it is so. */
export async function isInTheMiddle(): Promise<boolean> {
  try {
    const project = await stored();
    return project !== null && (await readMoving(project) !== null || (await openTurns(project)).length > 0);
  } catch (e) { console.warn("[store] it could not be seen if an act has ended", e); return true; }
}

export function turnsOnDemand(deps: TurnHereDeps) {
  let made: Promise<PictureTurns> | null = null;
  const part = () => (made ??= import("./turn-picture.js").then((m) => m.createPictureTurns(deps)));
  return {
    turn: async (...of: Parameters<PictureTurns["turn"]>): Promise<string | null> => (await part()).turn(...of),
    replace: async (...of: Parameters<PictureTurns["replace"]>): Promise<string | null> => (await part()).replace(...of),
    idle: async (): Promise<void> => { await (await made?.catch(() => null))?.idle(); },
    forget: (): void => { void made?.then((m) => m.forget(), () => {}); },
    /** At a start, in the tab that may write, after the parked notes are back and before an exhibit opens. Resolves to the
     *  exhibits that changed, for a linked folder, and to whether one is still in the middle: then the library must not be shown. */
    finish: async (): Promise<{ changed: string[]; stuck: boolean }> => {
      try {
        const project = await stored();
        // A move ends first (finishMoves). It takes this file along; while it cannot end, a turn would find half of its notes.
        if (project && await readMoving(project) !== null) return { changed: [], stuck: (await openTurns(project)).length > 0 };
        if (project && await readRecord(project, TURNING_FILE) !== null) return await (await import("./turn-picture.js")).finishTurns(deps);
      } catch (e) { console.error("[turn] an earlier turn could not be looked at; the next start tries again", e); return { changed: [], stuck: true }; }
      return { changed: [], stuck: false };
    },
  };
}
