// The notes of the whole library, for the cite palette and for every export (web publish, zip, folder).
// Not in publish-flows: App calls this from the startup chunk, and publish-flows is loaded on demand.
import { mapLimit, readyForShapes, type AnnotationLog, type AnnotationSession, type ClientId, type FsDirectory } from "@render/core";
import { loadNotes } from "./stored-notes.js";
import { warnAnnotationPublishCorruption, type CorruptLogFinding } from "./publish-warnings.js";

/** Exhibits read at the same time. Most of the wait is for storage. */
const EXHIBITS_AT_ONCE = 8;

export interface AllLogsRequest {
  /** With `objects`, a note at the address of a website is given at the one that Studio uses. */
  exhibits: readonly { id: string; slug: string; objects?: readonly { id: string }[] }[];
  author: ClientId;
  /** The live session of `slug`, or null if that exhibit is not the open one. It also has the notes that are
   *  not stored yet. */
  openSession: (slug: string) => AnnotationSession | null;
  openDir: (slug: string) => Promise<FsDirectory | null>;
  /** What is read gets published: warn about the exhibits whose notes are damaged, and list them. The cite
   *  palette leaves this out, because "Publish: ..." would be untrue there. */
  forPublish?: boolean;
}

/** Every exhibit's log by exhibit id, and the damaged ones in library order. */
export async function loadAllLogs(req: AllLogsRequest): Promise<{ byId: Record<string, AnnotationLog>; damaged: CorruptLogFinding[] }> {
  const byId: Record<string, AnnotationLog> = {};
  const damaged: CorruptLogFinding[] = [];
  const read = await mapLimit(req.exhibits, EXHIBITS_AT_ONCE, async ({ id, slug, objects }) => {
    const open = req.openSession(slug);
    if (open) return { id, slug, session: open };
    const dir = await req.openDir(slug);
    const session = dir ? await loadNotes(dir, req.author, slug, objects) : null;
    if (session) await readyForShapes(session.entries); // the library's list of notes shows each one's place
    return { id, slug, session };
  });
  // After all of them are read, because they do not end in library order.
  for (const { id, slug, session } of read) {
    byId[id] = session?.entries ?? [];
    if (!req.forPublish || !session) continue;
    const finding = warnAnnotationPublishCorruption(slug, session.entries.length, session.loadCorruption);
    if (finding) damaged.push(finding);
  }
  return { byId, damaged };
}
