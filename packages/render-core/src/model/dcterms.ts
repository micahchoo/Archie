// DCMI Metadata Terms vocabulary data (Dublin Core pipeline, Archie-c6bf).
//
// The 55 `rdf:Property` terms of http://purl.org/dc/terms/ — prefixed name, preferred display
// label — parsed from Tropy's bundled `dcterms.n3` via the research asset
// (docs/research/dublin-core-vocab.md §1.2; authoritative fallback
// ../tropy/res/vocab/dcterms.n3). dcterms: ONLY, never the legacy `dc:` elements (the 15 dc:
// labels are identical to their dcterms twins', so label matching covers both).
//
// Tropy's decoupling carries here (research asset §2/§4): the VOCABULARY supplies the menu of
// properties + default labels/comments; an entry references a property by prefixed name and may
// override the label per-entry (`MetadataEntry.label`) — display strings are resolved from this
// module, never hardcoded into entries.

import type { MetadataEntry } from "./model.js";

/** One dcterms property: prefixed name + preferred label. What it is for: `DCTERMS_COMMENTS`. */
export interface DctermsProperty {
  /** Prefixed name, e.g. "dcterms:creator". */
  property: `dcterms:${string}`;
  /** Preferred display label (the vocabulary's rdfs:label). */
  label: string;
}

const P = (name: string, label: string): DctermsProperty => ({ property: `dcterms:${name}`, label });

/** All 55 dcterms properties, in the research asset's inventory order (the 15 dc: twins first,
 *  then the refinements/extensions). */
export const DCTERMS_PROPERTIES: readonly DctermsProperty[] = [
  P("title", "Title"),
  P("creator", "Creator"),
  P("subject", "Subject"),
  P("description", "Description"),
  P("publisher", "Publisher"),
  P("contributor", "Contributor"),
  P("date", "Date"),
  P("type", "Type"),
  P("format", "Format"),
  P("identifier", "Identifier"),
  P("source", "Source"),
  P("language", "Language"),
  P("relation", "Relation"),
  P("coverage", "Coverage"),
  P("rights", "Rights"),
  P("abstract", "Abstract"),
  P("tableOfContents", "Table Of Contents"),
  P("alternative", "Alternative Title"),
  P("created", "Date Created"),
  P("issued", "Date Issued"),
  P("modified", "Date Modified"),
  P("available", "Date Available"),
  P("dateAccepted", "Date Accepted"),
  P("dateCopyrighted", "Date Copyrighted"),
  P("dateSubmitted", "Date Submitted"),
  P("valid", "Date Valid"),
  P("extent", "Extent"),
  P("medium", "Medium"),
  P("bibliographicCitation", "Bibliographic Citation"),
  P("spatial", "Spatial Coverage"),
  P("temporal", "Temporal Coverage"),
  P("accessRights", "Access Rights"),
  P("license", "License"),
  P("conformsTo", "Conforms To"),
  P("hasFormat", "Has Format"),
  P("hasPart", "Has Part"),
  P("hasVersion", "Has Version"),
  P("isFormatOf", "Is Format Of"),
  P("isPartOf", "Is Part Of"),
  P("isReferencedBy", "Is Referenced By"),
  P("isReplacedBy", "Is Replaced By"),
  P("isRequiredBy", "Is Required By"),
  P("isVersionOf", "Is Version Of"),
  P("references", "References"),
  P("replaces", "Replaces"),
  P("requires", "Requires"),
  P("provenance", "Provenance"),
  P("rightsHolder", "Rights Holder"),
  P("audience", "Audience"),
  P("educationLevel", "Audience Education Level"),
  P("mediator", "Mediator"),
  P("accrualMethod", "Accrual Method"),
  P("accrualPeriodicity", "Accrual Periodicity"),
  P("accrualPolicy", "Accrual Policy"),
  P("instructionalMethod", "Instructional Method"),
];

const byProperty = new Map(DCTERMS_PROPERTIES.map((p) => [p.property as string, p]));
const byLowerLabel = new Map(DCTERMS_PROPERTIES.map((p) => [p.label.toLowerCase(), p]));

/** The vocabulary's preferred display label for a prefixed name, or undefined for an unknown one. */
export function dctermsLabel(property: string): string | undefined {
  return byProperty.get(property)?.label;
}

/**
 * Import alias table (Archie-c6bf import mapping): common third-party manifest labels that mean a
 * dcterms property without being its preferred label. Keys are LOWERCASE (the matcher lowercases);
 * conservative on purpose — an alias that guesses wrong silently rewrites a curator's field, while
 * an unmatched label imports verbatim and loses nothing.
 */
export const IMPORT_LABEL_ALIASES: Readonly<Record<string, `dcterms:${string}`>> = {
  author: "dcterms:creator",
  authors: "dcterms:creator",
  artist: "dcterms:creator",
  keywords: "dcterms:subject",
  topic: "dcterms:subject",
  citation: "dcterms:bibliographicCitation",
  "call number": "dcterms:identifier",
};

/**
 * Match a third-party pair's label to a dcterms property: case-insensitive against the 55 preferred
 * labels, then the alias table. Returns the prefixed name or undefined (→ import verbatim). NB: a
 * match may still be EXCLUDED ({@link METADATA_EXCLUDED_PROPERTIES}) — callers check that next.
 */
export function matchDctermsProperty(label: string): `dcterms:${string}` | undefined {
  const key = label.trim().toLowerCase();
  if (key === "") return undefined;
  return byLowerLabel.get(key)?.property ?? IMPORT_LABEL_ALIASES[key];
}

/**
 * Properties NEVER offered/authored as metadata entries: each collides with a NATIVE Archie field
 * that already IS the corresponding IIIF typed slot (research asset §4 overlap flag — title=label,
 * description/abstract=summary, rights/license=rights+requiredStatement). Offering them would
 * publish two disagreeing title/rights surfaces. An import whose label maps here goes VERBATIM
 * (label+value, no property) — never double-authored, never clobbering a native field.
 */
export const METADATA_EXCLUDED_PROPERTIES: ReadonlySet<string> = new Set([
  "dcterms:title",
  "dcterms:description",
  "dcterms:abstract",
  "dcterms:rights",
  "dcterms:license",
]);

/** The default field set offered per level (research asset §4 — Tropy generic / Omeka defaults,
 *  minus what Archie owns natively). Seeds the blank rows of the Studio metadata editor; the pipeline
 *  itself accepts any non-excluded dcterms property. */
export const DEFAULT_METADATA_FIELDS: Readonly<Record<"library" | "exhibit" | "object", readonly `dcterms:${string}`[]>> = {
  library: ["dcterms:creator", "dcterms:publisher", "dcterms:date", "dcterms:identifier"],
  exhibit: ["dcterms:creator", "dcterms:date", "dcterms:subject"],
  object: ["dcterms:creator", "dcterms:date", "dcterms:subject", "dcterms:type", "dcterms:identifier", "dcterms:source"],
};

/**
 * The display label for one entry: the per-entry `label` override wins (Tropy's alternate-label
 * prior art — a curator who renamed a field meant it), else the dcterms vocabulary's preferred
 * label, else the property's local name for a dcterms property this build's vocabulary doesn't know
 * (forward compatibility beats printing a raw `dcterms:` prefix at a reader). `undefined` when the
 * entry carries neither — a shape `isMetadataEntry` already rejects, guarded here anyway.
 */
export function metadataEntryLabel(entry: MetadataEntry): string | undefined {
  const override = entry.label?.trim();
  if (override) return override;
  const property = entry.property;
  if (property) return dctermsLabel(property) ?? (property.slice("dcterms:".length) || undefined);
  return undefined;
}
