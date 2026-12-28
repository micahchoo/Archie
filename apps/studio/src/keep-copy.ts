import { AnnotationSession, mintLogicalId, remapArchieRefs, type AnnotationRecord, type ClientId, type LinkTarget, type NewNote, type W3CBody } from "@render/core";
import { NotStoredError } from "./library-meta.svelte.js";
import { enqueueSave, forgetFailedSaves } from "./save-queue.svelte.js";
import { clearExhibitAnnotations, openExhibitAnnotationsDir, type ExhibitMeta } from "./store.js";
import { BASE } from "./seed-data.js";

/**
 * "Keep a copy": the author's own exhibit made from a bundled example and the notes shown in it.
 * Objects, sections and readings keep their ids. Notes are new content, so each gets a new id.
 * An example is never published, so a link into it must become a link to the same thing in the copy.
 */
export function copyOfExample(example: ExhibitMeta, shown: readonly AnnotationRecord[], isTaken: (slug: string) => boolean): { exhibit: ExhibitMeta; notes: NewNote[] } {
  let slug = `${example.slug}-copy`, n = 2;
  while (isTaken(slug)) slug = `${example.slug}-copy-${n++}`;

  // Every id first: a note can link to one that comes after it.
  const carried = shown.filter((r) => !r.deleted).map((r) => ({ r, logicalId: mintLogicalId() }));
  const newIds = new Map(carried.map(({ r, logicalId }) => [r.logicalId, logicalId]));
  const relink = (md: string) => remapArchieRefs(md, (t: LinkTarget) => {
    if (t.exhibitSlug !== example.slug) return t;
    // A deleted note has no new id. The link keeps the old one, and publishing reports it.
    const note = t.noteLogicalId && newIds.get(t.noteLogicalId);
    return { ...t, exhibitSlug: slug, ...(note ? { noteLogicalId: note } : {}) };
  });
  const relinkBody = (b: W3CBody): W3CBody => ("value" in b && typeof b.value === "string" ? { ...b, value: relink(b.value) } : b);

  const from = `${BASE}${example.slug}/canvas/`, to = `${BASE}${slug}/canvas/`;
  const rehome = (iri: string) => (iri.startsWith(from) ? to + iri.slice(from.length) : iri);

  const { seedVersion: _omit, ...rest } = example; // a user copy is not a reconciled default
  return {
    exhibit: {
      ...rest, id: `ex-${slug}`, slug, title: `${example.title} (copy)`,
      objects: example.objects.map((o) => ({ ...o })),
      ...(example.sections ? { sections: example.sections.map((s) => (s.prose === undefined ? { ...s } : { ...s, prose: relink(s.prose) })) } : {}),
    },
    notes: carried.map(({ r, logicalId }) => ({
      logicalId,
      // A note on a whole object has the bare canvas IRI as its target.
      target: typeof r.target === "string" ? rehome(r.target) : { ...r.target, source: rehome(r.target.source) },
      ...(r.body !== undefined ? { body: Array.isArray(r.body) ? r.body.map(relinkBody) : relinkBody(r.body) } : {}),
      ...(r.motivation !== undefined ? { motivation: r.motivation } : {}),
      ...(r.reading !== undefined ? { reading: r.reading } : {}),
      ...(r.emphasis !== undefined ? { emphasis: r.emphasis } : {}),
      ...(r.wholeObject !== undefined ? { wholeObject: r.wholeObject } : {}),
      ...(r.geo !== undefined ? { geo: r.geo } : {}),
    })),
  };
}

/**
 * Store a copy, its notes before its exhibit. So the copy has its notes wherever the author is when it is stored, and
 * no copy without them stays behind: when one of the two cannot be stored, neither stays, and this throws
 * NotStoredError. False: this browser has no storage, so the notes are nowhere yet.
 */
export async function storeCopy({ exhibit, notes }: { exhibit: ExhibitMeta; notes: readonly NewNote[] }, author: () => ClientId, addExhibit: (exhibit: ExhibitMeta) => Promise<void>): Promise<boolean> {
  const { slug, title } = exhibit;
  let inStore = false;
  const stored = await enqueueSave(`ann:${slug}`, "Notes", async () => {
    await clearExhibitAnnotations(slug); // a page that closed between the two steps can have left some
    const dir = await openExhibitAnnotationsDir(slug);
    if (!dir) return;
    const session = new AnnotationSession(author);
    for (const note of notes) session.createNote(note);
    await session.save(dir, { baseUrl: BASE });
    inStore = true;
  });
  try {
    if (!stored) throw new NotStoredError(`“${title}” wasn't created.`);
    await addExhibit(exhibit);
  } catch (e) {
    forgetFailedSaves(slug); // Try again would store notes that belong to no exhibit
    await clearExhibitAnnotations(slug).catch(() => {});
    throw e;
  }
  return inStore;
}
