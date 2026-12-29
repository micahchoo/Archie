// The words that a visitor's search finds in a whole library (ADR-0030): `search.json` at the top of each tree. The
// gallery asks for it at the first typed letter. An open exhibit has its items and notes already and never needs it.
import { canvasIdFor } from "../iiif/canvasid.js";
import type { Exhibit, Library } from "../model/model.js";
import { commentTextOf } from "../query/published.js";
import { tagsOf } from "../query/filter.js";
import { targetSource } from "../spine/serialize.js";
import { asRead } from "../text/given-value.js";
import { itemWords } from "../text/item-words.js";
import { stripMarkdown } from "../text/strip-markdown.js";
import type { AnnotationRecord } from "../wadm/types.js";

export const SEARCH_FILE = "search.json";

export interface SearchNote {
  /** As in a link to the note. */
  id: string;
  /** Without markup. */
  text: string;
  /** Omitted when it has none. */
  tags?: string[];
}
export interface SearchItem {
  exhibitSlug: string;
  objectId: string;
  /** As {@link itemWords} gives them, so the title is the first line. */
  words: string;
  /** Omitted when it has none. */
  notes?: SearchNote[];
}
/** A text of an exhibit that is on no item: a section of its narrative, or what a reading says of itself. */
export interface SearchText {
  title: string;
  /** Without markup. */
  text: string;
  /** Where it is read, as in a link: the section, or for a reading its first note. */
  sectionId?: string;
  noteId?: string;
}
export interface SearchExhibit {
  slug: string;
  /** The values of its details, one on each line. Its title and description are in `exhibits.json`. */
  words: string;
  /** Omitted when it has none. */
  texts?: SearchText[];
}
/** Before `stamp()`. In the order of the library, and of each exhibit. `exhibits` is not in a file from before Archie
 *  wrote it: there a search must not say that no narrative has the word. */
export interface SearchFile { items: SearchItem[]; exhibits?: SearchExhibit[] }

function textsOf(exhibit: Exhibit, notes: readonly AnnotationRecord[], baseUrl: string): SearchText[] {
  const items = new Set(exhibit.objects.map((o) => canvasIdFor(baseUrl, exhibit.slug, o.id)));
  const sections = (exhibit.sections ?? []).map((s) => ({ title: s.title, text: stripMarkdown(s.prose ?? ""), sectionId: s.id }));
  // A reading is read beside a note of its own. One without a note is on no page.
  const readings = (exhibit.readings ?? []).flatMap((r) => {
    const first = notes.find((n) => n.reading === r.id && items.has(targetSource(n)));
    return first ? [{ title: r.name, text: stripMarkdown(r.prose ?? r.description ?? ""), noteId: first.logicalId }] : [];
  });
  return [...sections, ...readings];
}

/** `notesOf`: the notes of an exhibit as they are now, on the addresses of `baseUrl`. An exhibit that is hidden from the
 *  gallery is not in the file, because the file is public and would tell its name. A hidden item is not in it in any copy:
 *  only a reader opens this file, and Studio does not need it. */
export function buildSearchFile(library: Library, notesOf: (exhibit: Exhibit) => readonly AnnotationRecord[], baseUrl: string): SearchFile {
  const listed = library.exhibits.filter((e) => !e.unlisted).map((all) => ({ exhibit: { ...all, objects: all.objects.filter((o) => !o.hidden) }, notes: notesOf(all) }));
  const exhibits = listed.map(({ exhibit, notes }) => {
    const texts = textsOf(exhibit, notes, baseUrl);
    return { slug: exhibit.slug, words: itemWords(asRead({ label: "", metadata: exhibit.metadata })), ...(texts.length > 0 ? { texts } : {}) };
  });
  return { exhibits, items: listed.flatMap(({ exhibit, notes: all }) => {
    const on = new Map<string, SearchNote[]>();
    for (const note of all) {
      const text = stripMarkdown(commentTextOf(note) ?? ""), tags = tagsOf(note), item = targetSource(note);
      if (!text && tags.length === 0) continue; // only a picture
      if (!on.has(item)) on.set(item, []);
      on.get(item)!.push({ id: note.logicalId, text, ...(tags.length > 0 ? { tags } : {}) });
    }
    return exhibit.objects.map((o) => {
      const notes = on.get(canvasIdFor(baseUrl, exhibit.slug, o.id));
      return { exhibitSlug: exhibit.slug, objectId: o.id, words: itemWords(asRead(o)), ...(notes ? { notes } : {}) };
    });
  }) };
}

const isText = (v: unknown): v is string => typeof v === "string";
const isNote = (n: SearchNote | null): boolean => isText(n?.id) && isText(n.text) && (n.tags === undefined || (Array.isArray(n.tags) && n.tags.every(isText)));
const isItem = (i: SearchItem | null): boolean => isText(i?.exhibitSlug) && isText(i.objectId) && isText(i.words) && (i.notes === undefined || (Array.isArray(i.notes) && i.notes.every(isNote)));

const isPlace = (t: SearchText): boolean => isText(t.sectionId) || isText(t.noteId);
const isExhibit = (e: SearchExhibit | null): boolean => isText(e?.slug) && isText(e.words) && (e.texts === undefined || (Array.isArray(e.texts) && e.texts.every((t: SearchText | null) => isText(t?.title) && isText(t.text) && isPlace(t))));

/** The file as it was read, or null when it is not one of these: it is damaged, or a person's own. */
export function asSearchFile(doc: unknown): SearchFile | null {
  const { items, exhibits } = (doc ?? {}) as Partial<SearchFile>;
  if (!Array.isArray(items) || !items.every(isItem)) return null;
  if (exhibits === undefined) return { items };
  return Array.isArray(exhibits) && exhibits.every(isExhibit) ? { items, exhibits } : null;
}
/** Did Archie write this text? */
export function isOwnSearchFile(text: string): boolean {
  try {
    const doc = JSON.parse(text) as { schemaVersion?: unknown };
    return typeof doc?.schemaVersion === "number" && asSearchFile(doc) !== null;
  } catch { return false; }
}
