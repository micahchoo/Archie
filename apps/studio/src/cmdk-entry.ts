import { buildLinkIndex, commentTextOf, encodeLinkRef, foldForSearch, searchIn, stripMarkdown, targetSource, type AnnotationLog, type Library, type Search, type TileSourceDescriptor } from "@render/core";
import { exhibitNames } from "./exhibit-names.js";
import { mediaWord } from "./media-word.js";

/** What GalleryThumb draws. */
export interface EntryPicture { source: string; mediaType?: string | undefined; tileSource?: TileSourceDescriptor | undefined }

/** One citable target in the ⌘K picker: App asks for the entries, CmdK lists them and hands one back. */
export interface CmdEntry {
  id: string;
  kind: "note" | "exhibit" | "object";
  exhibitSlug: string;
  exhibitTitle: string;
  /** It is in the exhibit that is open. */
  here: boolean;
  label: string; // the note's text lead, the object label, or the exhibit title
  /** What it is, in words: "Image", "Exhibit", "Note on Plate 3". */
  what: string;
  text?: string; // all of the note's text, to find it by
  ref: string;   // the encoded archie: URI to insert
  picture?: EntryPicture;
}

/** Where the author is: the open exhibit comes first, and the note that is being written is not offered. */
export interface CiteFrom { slug: string; noteId?: string | null }

// A link label sits inside `[...]`, so strip brackets/newlines and keep it short + scannable.
const linkLabel = (s: string) => {
  const label = s.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim();
  return label.length > 70 ? `${label.slice(0, 69).trimEnd()}…` : label || "(untitled note)";
};

/**
 * Everything the author can cite. It reads the same index that publish checks links against, so the
 * picker cannot offer a link that publish then turns into plain text.
 */
export function buildCmdEntries(library: Library, getLog: (exhibitId: string) => AnnotationLog, from: CiteFrom): CmdEntry[] {
  const index = buildLinkIndex(library.exhibits, getLog);
  const inFull = exhibitNames(library.exhibits);
  const isHere = (e: { slug: string }) => e.slug === from.slug;
  return [...library.exhibits.filter(isHere), ...library.exhibits.filter((e) => !isHere(e))].flatMap(({ slug, title, objects }) => {
    const at = { exhibitSlug: slug, exhibitTitle: inFull({ slug, title }), here: slug === from.slug };
    type Item = (typeof objects)[number];
    const isMap = (o: Item) => o.tileSource?.kind === "xyz";
    const nameOf = (o: Item) => linkLabel(o.label ?? o.id);
    const pictureOf = (o: Item | undefined): { picture?: EntryPicture } => (o ? { picture: { source: o.source, mediaType: o.mediaType, ...(isMap(o) ? { tileSource: o.tileSource } : {}) } } : {});
    const cover = objects.find((o) => !isMap(o) && (o.mediaType ?? "image") === "image") ?? objects[0]; // as coverOf in gallery-data.ts
    const items = new Map(objects.map((o) => [o.id as string, o]));
    const notes = [...index.get(slug)!.notes.values()].filter((n) => n.logicalId !== from.noteId);
    return [
      { ...at, id: `ex:${slug}`, kind: "exhibit" as const, what: at.exhibitTitle.endsWith(` (${slug})`) ? `Exhibit (${slug})` : "Exhibit", label: linkLabel(title), ref: encodeLinkRef({ exhibitSlug: slug }), ...pictureOf(cover) },
      // Whole-Object cites (ADR-0018)
      ...objects.map((o) => ({ ...at, id: `o:${slug}:${o.id}`, kind: "object" as const, what: isMap(o) ? "Map" : mediaWord(o.mediaType) || "Image", label: nameOf(o), ref: encodeLinkRef({ exhibitSlug: slug, objectId: o.id }), ...pictureOf(o) })),
      ...notes.map((n) => {
        const text = stripMarkdown(commentTextOf(n) ?? ""), item = items.get(targetSource(n).split("/canvas/")[1] ?? "");
        return { ...at, id: `n:${slug}:${n.logicalId}`, kind: "note" as const, what: item ? `Note on ${nameOf(item)}` : "Note", label: linkLabel(text), text, ref: encodeLinkRef({ exhibitSlug: slug, noteLogicalId: n.logicalId }), ...pictureOf(item) };
      }),
    ];
  });
}

/** Finds entries by all their words. What has the query in its own name comes first: a note on “Plate 3” has it only in
 *  what it is on. */
export function entrySearch(entries: readonly CmdEntry[]): (query: string) => { search: Search; found: readonly CmdEntry[] } {
  const texts = entries.map((e) => foldForSearch(`${e.text ?? e.label} ${e.what} ${e.exhibitTitle} ${e.exhibitSlug}`)); // once, and not at each key
  const names = entries.map((e) => foldForSearch(e.text ?? e.label));
  return (query) => {
    const search = searchIn(texts, query);
    if (!query.trim()) return { search, found: entries };
    const hits = entries.map((_, i) => i).filter((i) => search.finds(texts[i]!));
    const named = new Set(hits.filter((i) => search.finds(names[i]!)));
    return { search, found: [...hits.filter((i) => named.has(i)), ...hits.filter((i) => !named.has(i))].map((i) => entries[i]!) };
  };
}
