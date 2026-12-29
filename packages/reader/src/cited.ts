// What the reference of a part of an exhibit says: its title, who made it, and whose credit and licence go with it.
import { citationFor, commentTextOf, stripMarkdown, type CitationInput, type RightsFields, type W3CAnnotation } from "@render/core";

/** The names that a note gives. They are those of its last editor, and of its writer only while nobody has changed it. */
export function namesOf({ creator, created, modified }: W3CAnnotation): { names: string[]; isFirstVersion: boolean } {
  const given = typeof creator === "object" ? [creator.name ?? []].flat() : []; // an address is not a name
  return { names: given.map((name) => name.trim()).filter(Boolean), isFirstVersion: created !== undefined && created === modified };
}

/** The first line of a note that has words, without its markup, and cut where it is long. */
export function titleOfNote(note: W3CAnnotation): string {
  const line = (commentTextOf(note) ?? "").split("\n").map(stripMarkdown).find(Boolean) ?? "Note";
  return line.length > 80 ? `${line.slice(0, 77).trimEnd()}…` : line;
}

/** What is cited. The exhibit has only its own rights, a section and a note are texts of the exhibit, and an item has
 *  rights of its own beside it. */
export type Cited =
  | { type: "exhibit" }
  | { type: "section"; title: string }
  | { type: "item"; title: string; rights: RightsFields }
  | { type: "note"; note: W3CAnnotation; item: RightsFields };

export function referenceOf(cited: Cited, exhibit: { title: string; rights: RightsFields; publishedAt?: string | undefined }, url: string | null): string {
  const of = (): CitationInput => {
    const inExhibit = { containerTitle: exhibit.title, rights: exhibit.rights };
    switch (cited.type) {
      case "exhibit": return { title: exhibit.title, type: "webpage", rights: exhibit.rights };
      case "section": return { ...inExhibit, title: cited.title, type: "chapter" };
      case "item": return { ...inExhibit, title: cited.title, rights: cited.rights, exhibit: exhibit.rights };
      case "note": {
        const { names, isFirstVersion } = namesOf(cited.note);
        return { ...inExhibit, title: titleOfNote(cited.note), item: cited.item, ...(isFirstVersion ? { authors: names } : {}) };
      }
    }
  };
  return citationFor({ ...of(), ...(url ? { url } : {}), ...(exhibit.publishedAt ? { publishedAt: exhibit.publishedAt } : {}) }).text;
}
