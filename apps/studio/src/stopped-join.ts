// The records of a join of two libraries that has not ended (join-store.ts, ADR-0032). This part is in the startup bundle,
// so it is only what a start needs.
import { readRecord } from "./act-record.js";
import { mayPersist } from "./save-queue.svelte.js";
import { endingPart, stored, type EndedMove } from "./stopped-move.js";

/** The media that a join is copying. As long as JOINING_FILE is not whole, they do not count and go again. */
export const JOIN_MEDIA_FILE = "joining-media.json";
/** All that changes. When this file is whole, the join counts. */
export const JOINING_FILE = "joining.json";

/** At a start, before anything reads the library: end the join, or the Undo of one, that a page did not. Resolves to what a
 *  linked folder has to change. When it rejects, a part of the library can lack the rest, so no session may start. */
export async function finishJoin(): Promise<EndedMove | null> {
  if (!mayPersist()) return null;
  // A library that is lost is for the start to tell (`openStored`), and this did not make it so.
  const project = await stored().catch((e: unknown) => { console.error("[store] it could not be seen if a join has ended", e); return null; });
  if (!project || (await readRecord(project, JOINING_FILE) === null && await readRecord(project, JOIN_MEDIA_FILE) === null)) return null;
  return (await endingPart(import("./join-store.js"))).endJoin(project);
}
