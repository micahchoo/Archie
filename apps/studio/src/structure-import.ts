// The section history that a library to be opened carries, in `{slug}/structure/history/`. Opening a library
// replaces the present one, so this history lands as it is. It is not merged with a history of the same
// address in the old library: that is another library's text, and a publish would put it on the site.
import { asExhibitId, isNotFound, readStructureReport, type FsDirectory, type StructureReadResult } from "@render/core";

/**
 * Read the section history that an incoming library (zip or folder) carries for one exhibit.
 *
 * REJECTS when a read fails. Reported as "none", a failed read would leave this browser without the
 * history, and the next save into that folder deletes a history that this browser does not have. Only a
 * directory that is not there means "none". A damaged page is reported in `corrupt`: a save keeps it.
 */
export async function readIncomingStructure(srcRoot: FsDirectory, slug: string, exhibitId: string): Promise<StructureReadResult> {
  let dir: FsDirectory;
  try {
    dir = await (await srcRoot.getDirectory(slug)).getDirectory("structure");
  } catch (e) {
    if (!isNotFound(e)) throw e;
    return { log: [], corrupt: [] };
  }
  const read = await readStructureReport(dir, "published", asExhibitId(exhibitId));
  const unread = read.corrupt.find((page) => page.unread);
  if (unread) throw new Error(`Couldn't read the section history of "${slug}" (${unread.url}): ${unread.reason}`);
  return read;
}
