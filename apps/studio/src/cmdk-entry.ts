import { buildLinkIndex, commentTextOf, encodeLinkRef, stripMarkdown, targetSource, type AnnotationLog, type Library } from "@render/core";

/** One citable target in the ⌘K picker: App asks for the entries, CmdK lists them and hands one back. */
export interface CmdEntry {
  id: string;
  kind: "note" | "exhibit" | "object";
  exhibitSlug: string;
  exhibitTitle: string;
  label: string; // the note's text lead, the object label, or the exhibit title
  text?: string; // all of the note's text, to find it by
  ref: string;   // the encoded archie: URI to insert
  thumb?: string; // optional preview image — feeds the Browse (tile) view
}

// A link label sits inside `[...]`, so strip brackets/newlines and keep it short + scannable.
const linkLabel = (s: string) => s.replace(/[[\]]/g, "").replace(/\s+/g, " ").trim().slice(0, 70) || "(untitled note)";

/**
 * Everything the author can cite. It reads the same index that publish checks links against, so the
 * picker cannot offer a link that publish then turns into plain text.
 * `thumbOf` gives the image of an object, or of the exhibit when no object is named; "" = none.
 */
export function buildCmdEntries(library: Library, getLog: (exhibitId: string) => AnnotationLog, thumbOf: (slug: string, objectId?: string) => string): CmdEntry[] {
  const index = buildLinkIndex(library.exhibits, getLog);
  return library.exhibits.flatMap(({ slug, title, objects }) => {
    const at = { exhibitSlug: slug, exhibitTitle: title };
    return [
      { ...at, id: `ex:${slug}`, kind: "exhibit" as const, label: linkLabel(title), ref: encodeLinkRef({ exhibitSlug: slug }), thumb: thumbOf(slug) },
      // Whole-Object cites (ADR-0018) — each object is a Browse tile and a Search row ("cite this folio").
      ...objects.map((o) => ({ ...at, id: `o:${slug}:${o.id}`, kind: "object" as const, label: linkLabel(o.label ?? o.id), ref: encodeLinkRef({ exhibitSlug: slug, objectId: o.id }), thumb: thumbOf(slug, o.id) })),
      ...[...index.get(slug)!.notes.values()].map((n) => ({ n, text: stripMarkdown(commentTextOf(n) ?? "") })).map(({ n, text }) => ({
        ...at, id: `n:${slug}:${n.logicalId}`, kind: "note" as const, label: linkLabel(text), text,
        ref: encodeLinkRef({ exhibitSlug: slug, noteLogicalId: n.logicalId }), thumb: thumbOf(slug, targetSource(n).split("/canvas/")[1] ?? ""),
      })),
    ];
  });
}
