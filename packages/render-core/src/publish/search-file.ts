// The words that a visitor's search finds in a whole library (ADR-0030): `search.json` at the top of each tree. The
// gallery asks for it at the first typed letter. An open exhibit has its items and notes already and never needs it.
import { canvasIdFor } from "../iiif/canvasid.js";
import type { Exhibit, Library } from "../model/model.js";
import { commentTextOf } from "../query/published.js";
import { tagsOf } from "../query/filter.js";
import { targetSource } from "../spine/serialize.js";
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
/** Before `stamp()`. In the order of the library, and of each exhibit. */
export interface SearchFile { items: SearchItem[] }

/** `notesOf`: the notes of an exhibit as they are now, on the addresses of `baseUrl`. An exhibit that is hidden from the
 *  gallery is not in the file, because the file is public and would tell its name. */
export function buildSearchFile(library: Library, notesOf: (exhibit: Exhibit) => readonly AnnotationRecord[], baseUrl: string): SearchFile {
  return { items: library.exhibits.filter((e) => !e.unlisted).flatMap((exhibit) => {
    const on = new Map<string, SearchNote[]>();
    for (const note of notesOf(exhibit)) {
      const text = stripMarkdown(commentTextOf(note) ?? ""), tags = tagsOf(note), item = targetSource(note);
      if (!text && tags.length === 0) continue; // only a picture
      if (!on.has(item)) on.set(item, []);
      on.get(item)!.push({ id: note.logicalId, text, ...(tags.length > 0 ? { tags } : {}) });
    }
    return exhibit.objects.map((o) => {
      const notes = on.get(canvasIdFor(baseUrl, exhibit.slug, o.id));
      return { exhibitSlug: exhibit.slug, objectId: o.id, words: itemWords(o), ...(notes ? { notes } : {}) };
    });
  }) };
}

const isText = (v: unknown): v is string => typeof v === "string";
const isNote = (n: SearchNote | null): boolean => isText(n?.id) && isText(n.text) && (n.tags === undefined || (Array.isArray(n.tags) && n.tags.every(isText)));
const isItem = (i: SearchItem | null): boolean => isText(i?.exhibitSlug) && isText(i.objectId) && isText(i.words) && (i.notes === undefined || (Array.isArray(i.notes) && i.notes.every(isNote)));

/** The file as it was read, or null when it is not one of these: it is damaged, or a person's own. */
export function asSearchFile(doc: unknown): SearchFile | null {
  const items = (doc as SearchFile | null)?.items;
  return Array.isArray(items) && items.every(isItem) ? { items } : null;
}
/** Did Archie write this text? */
export function isOwnSearchFile(text: string): boolean {
  try {
    const doc = JSON.parse(text) as { schemaVersion?: unknown };
    return typeof doc?.schemaVersion === "number" && asSearchFile(doc) !== null;
  } catch { return false; }
}
