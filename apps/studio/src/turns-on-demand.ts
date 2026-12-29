// Turning a picture (turn-picture.ts) loads at the first turn, or at a start that has one to finish.
import { safeKeys } from "./persisted.js";
import type { PictureTurns, TurnHereDeps } from "./turn-picture.js";

/** The key of what a turn leaves for the next start. */
export const TURN_KEYS = "archie.turn.";

export function turnsOnDemand(deps: TurnHereDeps) {
  let made: Promise<PictureTurns> | null = null;
  return {
    turn: async (...of: Parameters<PictureTurns["turn"]>): Promise<string | null> =>
      (await (made ??= import("./turn-picture.js").then((m) => m.createPictureTurns(deps)))).turn(...of),
    /** At a start, in the tab that may write, after the parked notes are back and before an exhibit opens. */
    finish: async (): Promise<void> => { if (safeKeys(TURN_KEYS).length > 0) await (await import("./turn-picture.js")).finishTurns(deps); },
  };
}
