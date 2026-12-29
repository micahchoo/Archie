// Client-side full-text search over a published exhibit's annotations (Q-3/Q-4).
// Headless, pure TS (no Svelte) — fully unit-testable. The notes are folded once when the finder opens; each key
// then asks the one search of all fields (render-core text/match.ts).
//
// Bodies are authored as markdown and rendered THROUGH snarkdown at display time
// (render-core `renderMarkdown`). For SEARCH we index the PLAIN PROSE: a hit must match the
// words a reader sees, never the `[text](url)` / `#heading` / `*emphasis*` markup. We reuse
// render-core's `stripMarkdown` (the one canonical strip — same helper Reader uses for list
// snippets) so there's one source of truth, not a viewer-local reinvention.

import {
  bestFirst,
  commentOfAnnotation,
  foldForSearch,
  searchIn,
  tagsOfAnnotation,
  stripMarkdown,
  type W3CAnnotation,
} from "@render/core";

/** One indexed document per annotation. `body` is markdown-stripped prose; `id` is the
 *  annotation id. */
export type SearchDoc = {
  id: string;
  body: string;
  tags: string[];
  /** Body and tags, folded. */
  find: string;
  /** The names of its item and its exhibit, folded (Search.findsAt). */
  place: string;
};

/** One searchable document for each annotation, in their order. `placeOf`: the names of what the note is in. */
export function buildSearchIndex(annotations: W3CAnnotation[], placeOf: (id: string) => string = () => ""): SearchDoc[] {
  return annotations.map((a) => {
    const body = stripMarkdown(commentOfAnnotation(a)), tags = tagsOfAnnotation(a);
    return { id: a.id, body, tags, find: foldForSearch([body, ...tags.map((t) => `#${t}`)].join(" ")), place: foldForSearch(placeOf(a.id)) };
  });
}

/**
 * WHERE a note lives, in the reader's own nouns (V106, Archie-9eeb).
 *
 * A result that says only what it found is half an answer: the reader can read the prose but has no
 * idea which of twenty-one folios it is on. This is the finder's half of the address ladder — the
 * NOUN half. It deliberately builds no hash: `ExhibitView.svelte`'s `locus` is the ONE address
 * writer, and activating a result routes through `arriveAtNote` → `locusNote` → that derivation, so
 * the finder never needs (and must never grow) an address model of its own.
 */
export type NoteLocus = {
  /** The object's authored label — what a reader calls it. Never a ULID. */
  objectLabel: string;
  /** Present only in a narrative, and only when ONE section activates this object (see below). */
  sectionTitle?: string;
};

/**
 * Map every note in the exhibit to the place it lives.
 *
 * Object attribution is free: `annotationsByObject` / `readingAnnotationsByObject` are KEYED by
 * object id, so the finder already knows which object a hit sits on. What it cannot know without
 * `objects` is what that object is CALLED — hence the label lookup. Base pages win over reading
 * overlays, matching `note-tree.flattenNotes`'s de-dupe order (the canonical walk — Phase 5), so a
 * note carried in both is attributed once and identically.
 *
 * Section attribution is deliberately conservative. A note is anchored to an OBJECT; a section
 * merely *activates* one, and a narrative spine may revisit the same object across several sections
 * (`Section.objectId`). When two sections share an object, no section owns the note —
 * naming one of them would be a confident lie about where the reader will land. So a section is
 * reported only when exactly one activates that object; otherwise the object name stands alone,
 * which is true either way.
 *
 * An object with no known label yields NO entry rather than a ULID-shaped one: a locus a reader
 * cannot read is worse than an honest absence, and the overlay renders nothing in that case.
 */
export function locateNotes(
  data: {
    annotationsByObject: Record<string, W3CAnnotation[]>;
    readingAnnotationsByObject: Record<string, Record<string, W3CAnnotation[]>>;
  },
  objects: readonly { id: string; label: string }[],
  sections?: readonly { id: string; title: string; objectId: string }[] | null,
): Map<string, NoteLocus> {
  const labelOf = new Map(objects.map((o) => [o.id, o.label]));

  // Titles of the sections that activate each object. Only a SOLE occupant is reported (see the doc comment).
  const sectionsByObject = new Map<string, string[]>();
  for (const s of sections ?? []) {
    const list = sectionsByObject.get(s.objectId);
    if (list) list.push(s.title);
    else sectionsByObject.set(s.objectId, [s.title]);
  }

  const out = new Map<string, NoteLocus>();
  const place = (objectId: string, notes: W3CAnnotation[]): void => {
    const objectLabel = labelOf.get(objectId);
    if (objectLabel === undefined || objectLabel === "") return; // honest absence, never a ULID
    const owning = sectionsByObject.get(objectId);
    const sole = owning?.length === 1 ? owning[0] : undefined;
    for (const a of notes) {
      if (!a.id || out.has(a.id)) continue; // first wins — base before readings
      out.set(a.id, {
        objectLabel,
        ...(sole !== undefined ? { sectionTitle: sole } : {}),
      });
    }
  };

  for (const [objectId, list] of Object.entries(data.annotationsByObject)) place(objectId, list);
  for (const [objectId, byReading] of Object.entries(data.readingAnnotationsByObject))
    for (const list of Object.values(byReading)) place(objectId, list);
  return out;
}

/** The search for all notes of the exhibit, whichever tags are on. */
export const searchNotes = (index: readonly SearchDoc[], query: string) => searchIn(index.map((d) => d.find), query, index.map((d) => d.place));

/** PURE finder (Q-4): tags OR each other (union of any note carrying ≥1 active tag); a text query
 *  ANDs that union (narrows it to notes also matching the prose/tag search). Notes with the words as they were
 *  typed come first, last those that have only some of them, and their item or exhibit the others, and else the order of the exhibit stays. No active tags + no
 *  query ⇒ everything (the open-overlay browse state). Extracted out of the overlay component so the
 *  filter semantics are unit-tested in isolation, never re-derived from the rendered DOM. */
export function filterResults(index: readonly SearchDoc[], query: string, activeTags: string[], search = searchNotes(index, query)): SearchDoc[] {
  // Case-insensitive: tags are authored free-form.
  const tagSet = new Set(activeTags.map((t) => t.toLowerCase()));
  const tagged = index.filter((d) => tagSet.size === 0 || d.tags.some((t) => tagSet.has(t.toLowerCase())));
  return bestFirst(tagged, (d) => search.finds(d.find) && search.findsPhrase(d.find), (d) => search.finds(d.find), (d) => search.findsAt(d.find, d.place));
}
