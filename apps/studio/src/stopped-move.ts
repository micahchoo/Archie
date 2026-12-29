// The record of a move that has not ended (move-content.ts, ADR-0031). This part is in the startup bundle, so it is only
// what a start needs: the move itself comes when there is something to end.
import { isNotFound, type FsDirectory, type Move, type Reading, type WorkingObjectMeta } from "@render/core";
import { readRecord } from "./act-record.js";
import type { Removal } from "./link-record.js";
import { safeKeys } from "./persisted.js";
import { residentProjectDir } from "./resident-store.js";
import { mayPersist } from "./save-queue.svelte.js";

export const MOVING_FILE = "moving.json";
export interface Moving {
  moves: Move[];
  /** The ids of what moves. With all of them at the new address in library.json, the move counts. */
  arrives: { slug: string; exhibit?: string; object?: string }[];
  /** Paths that are not there before the move, and paths that are not there after it. */
  made: string[];
  gone: string[];
  /** The item of each note that goes with an item. */
  notes: Record<string, string>;
  /** The items as they are in their new exhibit: a file whose name was taken there has another one. */
  items: Record<string, WorkingObjectMeta>;
  /** The readings that come along with the notes, by the address of the new exhibit. */
  readings: Record<string, Reading[]>;
  /** On the way back (`Back` in move-content.ts), by address: the readings that go again, and what the first exhibit had. */
  unread: Record<string, string[]>;
  order: Record<string, string[]>;
  covers: Record<string, string>;
  /** Of the move that this one takes back (`Mixed` in move-content.ts). */
  mixed: Record<string, string>;
}

/** A move that has come to its end. */
export interface EndedMove {
  /** The exhibits in which something changed: a linked folder has to write them again. */
  changed: string[];
  /** The exhibits that have media now which they had not: a linked folder has to copy these again. */
  filled: string[];
  /** What is not at its old place any more. */
  left: Removal[];
}

/** What ends a stopped move or turn could not be fetched. The library can be half at another place then, so it must not
 *  open: nothing is wrong with it, and the next start, with a connection, ends the act. */
export class EndingNotHereError extends Error {
  constructor(cause: unknown) {
    super("Archie was closed while it moved, turned or added something, and it must finish that first. The part of Archie that does it didn't load, so your library was not opened. Nothing is lost. Check your connection, then reload to try again.", { cause });
  }
}
/** Fetch the part that ends an act. */
export const endingPart = <T>(loading: Promise<T>): Promise<T> => loading.catch((cause: unknown) => { throw new EndingNotHereError(cause); });

export const readMoving = (project: FsDirectory): Promise<Moving | "torn" | null> => readRecord<Moving>(project, MOVING_FILE);
/** The library that is stored, or null. */
export const stored = (): Promise<FsDirectory | null> => residentProjectDir(false).catch((e: unknown) => { if (isNotFound(e)) return null; throw e; });

/** The addresses that a move which has not ended still needs. */
export async function movingAddresses(): Promise<Set<string>> {
  const project = await stored(), moving = project && await readMoving(project);
  return new Set(moving && moving !== "torn" ? moving.moves.flatMap((m) => [m.from.slug, m.to.slug]) : []);
}

/**
 * At a start, before anything reads the library: end the move that a page did not. Resolves to what
 * a linked folder has to change. Null: there was no move, or it was taken back. A tab that may not write leaves it to the one that may.
 */
export async function finishMoves(): Promise<EndedMove | null> {
  if (!mayPersist()) return null;
  const project = await stored();
  if (!project || (await readMoving(project) === null && safeKeys("archie.parkedNotes.").length === 0)) return null;
  return (await endingPart(import("./move-content.js"))).endMove(project);
}

/** The first tab can have a film open still, so its second copy could not go when the move was taken back. Try it again
 *  while this page is open. Nobody has to know: the library is right, and the record waits for the next start as well. */
let next: ReturnType<typeof setTimeout> | null = null;
export function endLater(wait = 5_000): void {
  next ??= setTimeout(() => {
    next = null;
    void (async () => {
      const project = mayPersist() ? await stored() : null;
      if (project && await readMoving(project) !== null) await (await import("./move-content.js")).takeBackLate();
    })().catch((e: unknown) => {
      console.warn("[store] what a stopped move left is still in use; it is tried again", e);
      endLater(Math.min(wait * 2, 60_000));
    });
  }, wait);
}
