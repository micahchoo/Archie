// The stored notes of one exhibit, with each note at the address where Studio looks for it. The stored log can still have
// the address of a website: a tab that may not write does not repair it, and on a full disk nobody can.
import { AnnotationSession, toWorkingAddresses, type ClientId, type FsDirectory } from "@render/core";

/** `objects`: the items of the exhibit. Without them the notes come as they are stored. */
export async function loadNotes(dir: FsDirectory, author: ClientId | (() => ClientId), slug: string, objects: readonly { id: string }[] = []): Promise<AnnotationSession> {
  const stored = await AnnotationSession.load(dir, author);
  const log = toWorkingAddresses(stored.entries, slug, objects.map((o) => o.id));
  if (log === stored.entries) return stored;
  const session = new AnnotationSession(author, log); // its first save writes every page, so it repairs the store too
  session.loadCorruption = stored.loadCorruption;
  return session;
}
