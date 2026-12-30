// The reference of what is open: who made it, and whose credit and licence go with it. Apart from cited.ts, because only
// the share panel needs it, and an exhibit page must not fetch it before that opens.
import { bibtexText, citationFor, type CitationInput, type RightsFields, type W3CAnnotation } from "@render/core";
import { namesOf, titleOfNote } from "./cited.js";

/** What is cited. The exhibit has only its own rights, a section and a note are texts of the exhibit, and an item has
 *  rights of its own beside it. */
export type Cited =
  | { type: "exhibit" }
  | { type: "section"; title: string }
  | { type: "item"; title: string; rights: RightsFields }
  | { type: "note"; note: W3CAnnotation; item: RightsFields };

export interface CitedExhibit { title: string; rights: RightsFields; publishedAt?: string | undefined }

export function referenceOf(cited: Cited, exhibit: CitedExhibit, url: string | null): { text: string; bibtex: string } {
  const of = (): CitationInput => {
    const inExhibit = { containerTitle: exhibit.title, rights: exhibit.rights };
    switch (cited.type) {
      case "exhibit": return { title: exhibit.title, type: "webpage", rights: exhibit.rights };
      case "section": return { ...inExhibit, title: cited.title, type: "chapter" };
      case "item": return { ...inExhibit, title: cited.title, rights: cited.rights, exhibit: exhibit.rights };
      case "note": {
        const { writer, editor } = namesOf(cited.note);
        return { ...inExhibit, title: titleOfNote(cited.note), item: cited.item, ...(writer && writer === editor ? { authors: [writer] } : {}) };
      }
    }
  };
  const { csl, text } = citationFor({ ...of(), ...(url ? { url } : {}), ...(exhibit.publishedAt ? { publishedAt: exhibit.publishedAt } : {}) });
  return { text, bibtex: bibtexText(csl) };
}
