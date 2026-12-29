// A formatted, copyable reference for whatever the reader is looking at (V102, Archie-3ea1).
//
// PRIOR ART: quire's citation component
// (`packages/11ty/_includes/components/citation/page.js`) adapts page data to a CSL-JSON `webpage`
// item — `author`, `container-title`, `editor`, `issued.date-parts`, `publisher`,
// `publisher-place`, `title`, `type`, `URL` — and hands it to a formatter plugin that renders MLA or
// Chicago. This module deliberately copies quire's FIELD MAPPING and stops short of its formatter.
//
// WHY NOT A REAL CSL FORMATTER. Rendering true MLA/Chicago means citation-js or citeproc — a new
// runtime dependency in the viewer's island graph, which is the exact shape that has bitten this repo
// three times (`.claude/rules/viewer-optimizedeps-bare-includes.md`) and would land on the embed's
// eager budget too. A reader copying a reference into a paper restyles it to their venue anyway. So:
// emit the CSL-JSON (the interchange format — paste it into Zotero and it IS a real citation) and one
// plainly-formatted Chicago-ish line beside it. The CSL item is the part that must be RIGHT; the
// string is a convenience over it, and is built FROM it so the two cannot disagree.
//
// The inputs are all already-resolved published values (ADR: the opt-in cascade collapses at publish),
// so this never re-runs inheritance — same rule the credit line follows.

import { dctermsLabel } from "../model/dcterms.js";
import { valueText } from "../text/given-value.js";
import type { MetadataEntry, RightsFields } from "../model/model.js";

/** A CSL-JSON name variable (quire `name.js`: family/given split). */
export interface CslName {
  family: string;
  given?: string;
}

/** The subset of CSL-JSON this maps onto — quire's `page.js` field set, minus what Archie has no
 *  source for (`editor`, `publisher-place`). Extra keys are legal CSL and are simply absent here. */
export interface CslItem {
  id: string;
  type: "graphic" | "chapter" | "webpage";
  title: string;
  "container-title"?: string;
  /** Who made the whole, where that is not who made the part. A CSL variable: "the book author for a book chapter". */
  "container-author"?: CslName[];
  author?: CslName[];
  publisher?: string;
  issued?: { "date-parts": number[][] };
  URL?: string;
  /** The IIIF `requiredStatement` — a MUST-display credit, carried so a pasted citation keeps it. */
  note?: string;
  /** The licence URI. CSL has no rights variable; the renderers print it as its own segment or field. Absent where the
   *  part and the whole each have their own: `note` then names each credit with its licence. */
  rights?: string;
}

export interface CitationInput {
  /** What is being cited — an object, a section, a note, or the exhibit itself. */
  title: string;
  /** The exhibit (or library) the cited thing sits in. */
  containerTitle?: string;
  /** The address for this exact rung — READ from the live address, never re-derived (Archie-99b1). */
  url?: string;
  /** Already-resolved rights for the cited thing: credit, licence, Dublin Core. A note or a section is a text of the
   *  exhibit and has none of its own, so there these are the exhibit's. */
  rights?: RightsFields;
  /** For an item: the rights of the exhibit it is in. They are named as the exhibit's, because its author did not say
   *  that they are the item's too. */
  exhibit?: RightsFields;
  /** For a note: the rights of the item it is on. */
  item?: RightsFields;
  /** Who wrote a note, where it says so. */
  authors?: readonly string[];
  /** When the website was published (ISO 8601). `dcterms:date` is no answer to that: it is the date of the thing in
   *  the picture, and gave a web page the year 1404. */
  publishedAt?: string;
  /** Stable id for the CSL item — the note's logical id, the object id, the slug. */
  id?: string;
  /** `graphic` for an object/note on an image, `chapter` for a narrative section. Default `graphic`. */
  type?: CslItem["type"];
}

/** Case-folded property/label match against the Dublin Core entries. */
function metaValues(entries: MetadataEntry[] | undefined, property: string): string[] {
  if (!entries) return [];
  const wantLabel = dctermsLabel(property)?.toLowerCase();
  const out: string[] = [];
  for (const e of entries) {
    const label = (e.label ?? "").trim().toLowerCase();
    const matches = e.property === property || (wantLabel !== undefined && label === wantLabel);
    const v = valueText(e.value).trim();
    if (matches && v !== "") out.push(v);
  }
  return out;
}

/** Words of a body, not of a person. */
const BODY = /\b(library|museum|archives?|collections?|university|college|school|foundation|institute?|institution|group|society|club|association|committee|council|church|parish|press|company|department|office|ministry|agency|trust|project|studio|team|union|bureau|service|administration)\b/i;

/** Split a display name into CSL family/given, only where the author did it: "Moseley, Christopher", the way a library
 *  catalogue writes a person. Every other name stays whole as `family`, which is also how CSL and CFF represent an
 *  institution. The last word of a name is not always a family name: "Riverside Study Group" became "Group, R. S.", and
 *  "Unknown scribe" became "scribe, U.". A name in its natural order is right in every style, if not in the style's order. */
export function cslName(full: string): CslName {
  const name = full.trim();
  const [, family, given] = /^([^,]+),\s*([^,]+)$/.exec(name) ?? [];
  if (!family || !given || BODY.test(name) || /\d/.test(name) || given.trim().split(/\s+/).length > 3) return { family: name };
  return { family: family.trim(), given: given.trim() };
}

/** First 4-digit year in a date ("ca. 1404–1438" → 1404). Undefined when there is none —
 *  never a guess: a wrong year in a citation is worse than an absent one. */
export function yearOf(text: string | undefined): number | undefined {
  const m = text?.match(/\b(\d{4})\b/);
  return m ? Number(m[1]) : undefined;
}

/** The credit and the licence, each with the thing that it is of when there is more than one: the item first. */
function creditOf({ rights, exhibit, item }: CitationInput): Pick<CslItem, "note" | "rights"> {
  const said = (r: RightsFields | undefined) => [valueText(r?.requiredStatement?.value ?? "").trim().replace(/\.$/, ""), r?.rights].filter(Boolean).join(". ");
  const own = said(rights), others = [["Item: ", said(item)], ["", own], ["Exhibit: ", said(exhibit)]] as const;
  if (others.every(([name, text]) => !name || !text || text === own)) {
    const credit = valueText(rights?.requiredStatement?.value ?? "");
    return { ...(credit ? { note: credit } : {}), ...(rights?.rights ? { rights: rights.rights } : {}) };
  }
  return { note: others.filter(([name, text]) => text && (!name || text !== own)).map(([name, text]) => `${name || (item ? "Exhibit: " : "")}${text}`).join(". ") };
}

/** Build the CSL-JSON item. Pure. */
export function cslItemFor(input: CitationInput): CslItem {
  const creators = metaValues(input.rights?.metadata, "dcterms:creator"), written = !!input.authors?.length;
  const authors = written ? input.authors! : creators;
  const whole = written ? creators : metaValues(input.exhibit?.metadata, "dcterms:creator");
  const publisher = [input.rights, input.exhibit].flatMap((r) => metaValues(r?.metadata, "dcterms:publisher"))[0];
  const year = yearOf(input.publishedAt);
  return {
    id: input.id ?? input.title,
    type: input.type ?? "graphic",
    title: input.title,
    ...(input.containerTitle ? { "container-title": input.containerTitle } : {}),
    ...(input.containerTitle && whole.length && whole.join() !== authors.join() ? { "container-author": whole.map(cslName) } : {}),
    ...(authors.length ? { author: authors.map(cslName) } : {}),
    ...(publisher ? { publisher } : {}),
    ...(year !== undefined ? { issued: { "date-parts": [[year]] } } : {}),
    ...(input.url ? { URL: input.url } : {}),
    ...creditOf(input),
  };
}

/** A part of a reference ends with one full stop, also when the text has its own end. */
const ended = (text: string): string => (/[.?!…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`);

const nameText = (n: CslName): string => (n.given ? `${n.given} ${n.family}` : n.family);

/**
 * A plain Chicago-ish reference, built FROM the CSL item so the two can never drift.
 *
 * Shape: `Author. "Title." Container. Publisher, Year. Credit. Licence. URL.`, and `In Container, by Author.` where the
 * whole is by another. Chicago does so for a part of a book: `Harris, Muriel. "Talk to Me." In A Tutor's Guide, edited by
 * Ben Rafoth.`
 * Every segment is omitted when its source field is absent — no empty brackets, no "n.d.", no
 * placeholder the reader has to delete. A citation that invents structure it does not have is worse
 * than a short one.
 */
export function citationText(item: CslItem): string {
  const parts: string[] = [];
  if (item.author?.length) parts.push(ended(item.author.map(nameText).join(", ")));
  parts.push(`“${ended(item.title)}”`);
  const whole = item["container-author"]?.map(nameText).join(", ");
  if (item["container-title"]) parts.push(ended(whole ? `In ${item["container-title"]}, by ${whole}` : item["container-title"]));
  const year = item.issued?.["date-parts"]?.[0]?.[0];
  if (item.publisher && year !== undefined) parts.push(`${item.publisher}, ${year}.`);
  else if (item.publisher) parts.push(ended(item.publisher));
  else if (year !== undefined) parts.push(`${year}.`);
  if (item.note) parts.push(ended(item.note));
  if (item.rights) parts.push(`${item.rights}.`);
  if (item.URL) parts.push(item.URL);
  return parts.join(" ");
}

/** The whole projection: the interchange item plus its rendered line. */
export function citationFor(input: CitationInput): { csl: CslItem; text: string } {
  const csl = cslItemFor(input);
  return { csl, text: citationText(csl) };
}

/**
 * APA 7 reference, built FROM the CSL item like `citationText` — same omit-what-you-lack rule.
 *
 * Shape: `Author. (Year). Title. Container. Publisher. URL`
 * APA's "n.d." for a missing date is DELIBERATELY not emitted. "n.d." is a positive claim that no
 * date exists; Archie's absence means nobody recorded one, which is a different fact. A reader adding
 * this to a paper knows their own venue's rule; inventing the claim for them is the error.
 */
export function apaText(item: CslItem): string {
  const parts: string[] = [];
  // APA inverts to `Family, G.` — but an institutional name (cslName kept it whole, no `given`) is a
  // group author and stays exactly as written.
  const apaName = (n: CslName): string => (n.given ? `${n.family}, ${n.given.split(/\s+/).map((g) => `${g[0]!.toUpperCase()}.`).join(" ")}` : n.family);
  if (item.author?.length) parts.push(ended(item.author.map(apaName).join(", ")));
  const year = item.issued?.["date-parts"]?.[0]?.[0];
  if (year !== undefined) parts.push(`(${year}).`);
  parts.push(ended(item.title));
  // APA: "In E. E. Editor (Ed.), Title of work". There the initials come first.
  const whole = item["container-author"]?.map((n) => (n.given ? `${n.given.split(/\s+/).map((g) => `${g[0]!.toUpperCase()}.`).join(" ")} ${n.family}` : n.family)).join(", ");
  if (item["container-title"]) parts.push(ended(whole ? `In ${whole}, ${item["container-title"]}` : item["container-title"]));
  if (item.publisher) parts.push(ended(item.publisher));
  if (item.URL) parts.push(item.URL);
  return parts.join(" ");
}

/** Escape the characters LaTeX treats as special inside a field value. */
const bibEscape = (s: string): string => s.replace(/[\\{}$&#%_~^]/g, (c) => `\\${c}`);

/** A BibTeX key: ASCII word characters only, so it is safe in every .bib parser. */
const bibKey = (item: CslItem): string => (item.id || item.title).replace(/[^A-Za-z0-9]+/g, "").slice(0, 40) || "archie";

/**
 * A BibTeX entry. `@misc` for everything: Archie cites images, notes and exhibit pages, none of
 * which is an `@article`/`@book`, and `@misc` is the type every BibTeX style renders without a
 * custom .bst. Fields absent from the CSL item are absent here — same rule as the other two.
 */
export function bibtexText(item: CslItem): string {
  // Values here are already escaped: the braces round an institutional author are BibTeX grouping, so
  // they must not pass through bibEscape with the name.
  const fields: Array<[string, string]> = [];
  const names = (all: CslName[]) => all.map((n) => (n.given ? bibEscape(`${n.given} ${n.family}`) : `{${bibEscape(n.family)}}`)).join(" and ");
  if (item.author?.length) fields.push(["author", names(item.author)]);
  const plain = (key: string, value: string) => fields.push([key, bibEscape(value)]);
  plain("title", item.title);
  if (item["container-title"]) plain("booktitle", item["container-title"]);
  if (item["container-author"]) fields.push(["bookauthor", names(item["container-author"])]);
  if (item.publisher) plain("publisher", item.publisher);
  const year = item.issued?.["date-parts"]?.[0]?.[0];
  if (year !== undefined) plain("year", String(year));
  if (item.URL) plain("url", item.URL);
  if (item.note) plain("note", item.note);
  if (item.rights) plain("rights", item.rights);
  const body = fields.map(([k, v]) => `  ${k} = {${v}}`).join(",\n");
  return `@misc{${bibKey(item)},\n${body}\n}`;
}

const CFF_MARK = "# Archie writes this file again with each publish. To keep a version of your own, remove this line and make your changes.";
/** What Archie wrote before the mark: these lines, in this order, and no other line. */
const CFF_BEFORE_THE_MARK = /^cff-version: 1\.2\.0\nmessage: "If you use this work, please cite it as below\."\ntitle: ".*"\nauthors:\n(?: {2}- (?:name|family-names): ".*"\n(?: {4}given-names: ".*"\n)?)+type: dataset\n(?:url: ".*"\n)?(?:license-url: ".*"\n)?$/;
/** Did Archie write this CITATION.cff? Any other one is the author's. */
export const isOwnCitationFile = (text: string): boolean => text.startsWith(CFF_MARK) || CFF_BEFORE_THE_MARK.test(text);

/**
 * A CITATION.cff document for the published tree's root, or `undefined`.
 *
 * `undefined` is the important half. The CFF 1.2.0 schema makes `authors` REQUIRED, so a library with
 * no recorded creator cannot produce a valid file — and an invalid CITATION.cff is worse than none:
 * GitHub's "Cite this repository" widget reads it, and a half-record teaches every downstream tool a
 * wrong fact with the repository's own authority behind it. Validate-and-omit, as the ticket says.
 * Hand-written YAML (a serializer would be a dependency for six keys) — every value is quoted and
 * escaped, so a title containing `:` or a quote cannot break the document.
 */
export function citationCff(input: CitationInput): string | undefined {
  const item = cslItemFor(input);
  if (!item.author?.length) return undefined;
  const q = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const lines = [
    CFF_MARK,
    "cff-version: 1.2.0",
    `message: ${q("If you use this work, please cite it as below.")}`,
    `title: ${q(item.title)}`,
    "authors:",
    // CFF distinguishes a person (family-names/given-names) from an entity (name). cslName already
    // made that determination once — reuse it rather than re-deciding here.
    ...item.author.flatMap((a) => (a.given ? [`  - family-names: ${q(a.family)}`, `    given-names: ${q(a.given)}`] : [`  - name: ${q(a.family)}`])),
    "type: dataset",
  ];
  // NO `date-released`. CFF types it as a full date and Archie usually holds only a year (dcterms:date
  // is free text — "ca. 1404-1438"), so emitting it would mean inventing a month and a day. That is
  // the half-record this function exists to refuse, and a fabricated January 1st is indistinguishable
  // from a real one to every tool that reads it.
  if (item.URL) lines.push(`url: ${q(item.URL)}`);
  if (item.rights) lines.push(`license-url: ${q(item.rights)}`);
  return `${lines.join("\n")}\n`;
}
