// Turning a picture (turn-picture.ts) loads at the first turn, or at a start that has one to finish.
import { isNotFound } from "@render/core";
import { readRecord } from "./act-record.js";
import { residentProjectDir } from "./resident-store.js";
import type { PictureTurns, TurnHereDeps } from "./turn-picture.js";

/** What the turns of a page leave for the next start. */
export const TURNING_FILE = "turning.json";

export function turnsOnDemand(deps: TurnHereDeps) {
  let made: Promise<PictureTurns> | null = null;
  return {
    turn: async (...of: Parameters<PictureTurns["turn"]>): Promise<string | null> =>
      (await (made ??= import("./turn-picture.js").then((m) => m.createPictureTurns(deps)))).turn(...of),
    /** At a start, in the tab that may write, after the parked notes are back and before an exhibit opens. Resolves to the
     *  exhibits that changed, for a linked folder. */
    finish: async (): Promise<string[]> => {
      try {
        const project = await residentProjectDir(false).catch((e: unknown) => { if (isNotFound(e)) return null; throw e; });
        if (project && await readRecord(project, TURNING_FILE) !== null) return await (await import("./turn-picture.js")).finishTurns(deps);
      } catch (e) { console.error("[turn] an earlier turn could not be looked at; the next start tries again", e); }
      return [];
    },
  };
}
