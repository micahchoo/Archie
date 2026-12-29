// The address of the item that a note is on. Studio finds the notes of an item by its working address
// (WORKING_IRI_BASE), and a published site has addresses of its own. A site that comes without its history files, or
// that Studio did not make, gives those to the notes that are read from it.
import { rebaseCanvasId } from "../iiif/canvasid.js";
import { WORKING_IRI_BASE } from "../publish/working.js";
import type { AnnotationLog, AnnotationRecord } from "../wadm/types.js";

/** `iri` at the working address, when it surely names an item of the exhibit `slug`. Any other one stays. */
export function toWorkingAddress(iri: string, slug: string, objectIds: ReadonlySet<string>): string {
  const at = iri.lastIndexOf(`${slug}/canvas/`);
  if (at > 0 && iri[at - 1] !== "/") return iri; // `geo-map/canvas/…` is not of the exhibit `map`
  return rebaseCanvasId(iri, WORKING_IRI_BASE, slug, (id) => objectIds.has(id));
}

/**
 * The whole log of the exhibit `slug` with each note on the working address of its item: every version, and deleted
 * notes too. Use it for any log that comes from outside, before it is stored or merged. `objectIds` are the items of
 * the exhibit that the log belongs to.
 *
 * Only the address changes. A version keeps its id, so a merge with a copy that has the old address finds it again.
 * What a person wrote in a note is never changed. Returns the same log when nothing had to change.
 */
export function toWorkingAddresses(log: AnnotationLog, slug: string, objectIds: Iterable<string>): AnnotationLog {
  const ids = new Set(objectIds);
  let changed = false;
  const next = log.map((record): AnnotationRecord => {
    const { target } = record, old = typeof target === "string" ? target : target.source;
    const source = toWorkingAddress(old, slug, ids);
    if (source === old) return record;
    changed = true;
    return { ...record, target: typeof target === "string" ? source : { ...target, source } };
  });
  return changed ? next : log;
}
