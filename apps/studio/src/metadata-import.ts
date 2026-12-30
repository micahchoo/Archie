// Catalogue-spreadsheet → OBJECT METADATA bulk import (Archie-3754). A small institution arrives with
// half its archive in folders and half in a collections-system export; folder ingest handles the first
// half, and this is the door for the second. At 1,000 objects, typing is not a plan.
//
// A DELIBERATE DIVERGENCE FROM csv-import.ts, recorded so it is not re-litigated. That module's dialect
// is ZERO-CONFIG for a conforming header — an annotation sheet is authored TO Archie's spec by someone
// who chose to annotate in Excel, so it never needs a mapping step (csv-import.ts csvHeaderConforms
// gates that; since Archie-96e6 a NONconforming sheet there may point columns at dialect roles through
// the shared mapper, but mapping stays opt-in). A catalogue export is different: it is produced by
// someone else's collections system and cannot be reshaped on demand, so a fixed dialect pushes the
// reshaping onto the institution, which is the audience least equipped to do it. Hence a
// COLUMN-MAPPING step as the DEFAULT path here (Archie-3754 "UI/UX decided", Archie-34a2 decision 12).
// What IS shared since Archie-96e6: csv-import's `parseCsv` (RFC 4180, no new dependency), its
// skip-and-report row tolerance, and the mapping STEP itself (ColumnMapper.svelte / column-mapper.ts)
// — only the dropdown vocabulary differs (FieldTargets here, dialect roles there).
//
// THE FOUR CONTRACTS THIS MODULE HOLDS
//
// 1. KEYED PARTIAL PATCHES (.claude/rules/metadata-rights-keyed-writebacks.md). A patch carries ONLY the
//    keys the curator mapped. It never reconstructs a whole `RightsFields`, so an import that maps a
//    license can never blank a `metadata` array and vice versa. The patch-shape section
//    of metadata-import.test.ts pins it.
//
// 2. RE-IMPORT UPDATES, IDEMPOTENTLY (Archie-3754 DECIDED 2026-07-27). Same sheet + same mapping + same
//    key = the same objects, byte for byte. A key whose value already equals the object's current value
//    is OMITTED from the patch, so a second run reports "nothing changed" rather than churning the store.
//
// 3. A BLANK CELL SAYS NOTHING — it does not clear. Catalogue exports are sparse by nature; reading an
//    empty cell as "delete what's there" would make one import destroy data the sheet never described.
//    Clearing a field stays a deliberate act in the object's own editor.
//
// 4. PER-ROW TOLERANCE (render-core-data-integrity contract #2, and csv-import's own precedent). A row
//    that matches nothing, matches two things, or carries a malformed license is SKIPPED and REPORTED by
//    spreadsheet line number. A whole-file refusal is reserved for a file with no header or no match
//    column — the two conditions under which no row could ever be read.

import {
  DEFAULT_ATTRIBUTION_LABEL,
  DCTERMS_PROPERTIES,
  LICENSES,
  METADATA_EXCLUDED_PROPERTIES,
  matchDctermsProperty,
  mimeFromName,
  type MetadataEntry,
  type RightsFields,
  isHttpUrl,
} from "@render/core";
import { COMMA } from "./commas.js";
import { csvCell, parseCsv } from "./csv-import.js";
import { spellingIn, tagsInUse, type Respelt } from "./item-tags.js";
import { editLabelOf } from "./metadata-rows.js";
import { addressesOf } from "./slug.js";

// ---------------------------------------------------------------------------------------------
// The mapping model
// ---------------------------------------------------------------------------------------------

/** The Archie fields a column can be pointed at.
 *  - `ignore` — the column is carried by the sheet and wanted by nobody (accession dates, internal notes).
 *  - `native` — a field Archie owns as a typed slot: the object's name, its description, its license, its
 *    credit. These are exactly the ground `METADATA_EXCLUDED_PROPERTIES` keeps OUT of Dublin Core, so a
 *    title lands in `label` and never also as a `dcterms:title` — publish never emits two disagreeing
 *    title surfaces (model/dcterms.ts:127-140).
 *  - `dcterms` — any NON-excluded dcterms property (creator, date, identifier, subject, type, source …),
 *    stored as a `MetadataEntry` in the object's `metadata` array. */
export type FieldTarget =
  | { kind: "ignore" }
  | { kind: "native"; field: NativeField }
  | { kind: "dcterms"; property: string };

export type NativeField = "label" | "summary" | "rights" | "credit";

/** How a sheet row finds its object. A user choice, not a fixed rule — an institutional export rarely
 *  carries anything Archie minted (Archie-3754: "folder ingest mints its own" ids).
 *  - `archieId` — Archie's own object id. What {@link buildMetadataCsvTemplate} emits, so the
 *    export-fill-reimport door matches with no guessing at all.
 *  - `filename` — the imported file's name. See {@link filenameKeysOf} for why this is a TIERED match
 *    rather than one string comparison.
 *  - `path` — the object's `source` as stored (an `/assets/…` path, a remote URL, a IIIF service base).
 *    For a sheet that lists two same-named files in different folders, this is the key that separates them.
 *  - `identifier` — the object's existing `dcterms:identifier` metadata value. The key for a second pass
 *    over a library whose identifiers a FIRST pass already wrote. */
export type MatchKey = "archieId" | "filename" | "path" | "identifier";

/** One import's configuration: what each column means, and which column finds the object.
 *  `targets` is index-aligned with the header row — NOT keyed by header text, because a catalogue export
 *  may repeat a header ("Date", "Date") and two columns must stay separately mappable. */
export interface ColumnMapping {
  /** One target per header column, index-aligned. A shorter array reads as `ignore` past its end. */
  targets: FieldTarget[];
  /** The index of the column holding the match key. */
  matchColumn: number;
  matchKey: MatchKey;
  /** The sign between the tags of one cell, besides `|`. Only tags have it: a comma or a semicolon can be part of a name. */
  tagSeparator?: TagSeparator;
  /** The person looked at the rows that nothing proves ({@link MetadataImportPlan.unproven}), and says that they are right. */
  takeUnproven?: boolean;
}

/** ";," = at each semicolon, and in a cell that has none at each comma: several people often write one list. */
export type TagSeparator = "" | ";" | "," | ";,";

/** What the planner needs to know about one object to match it and to compute a minimal patch. */
export interface ImportObject extends RightsFields {
  id: string;
  source: string;
  label: string;
  summary?: string;
  /** The preserved-original storage name, when the object was imported with one. */
  originalName?: string;
  provenance?: { originalName?: string };
  /** The name of the file as the author had it; not there on an older item, or on one from the web. */
  fileName?: string;
}

// ---------------------------------------------------------------------------------------------
// The patch
// ---------------------------------------------------------------------------------------------

/** The patch one row produces — a KEYED PARTIAL over the object's fields. Every key is present ONLY
 *  because the curator mapped a column to it AND the incoming value differs from what is stored.
 *  There is no `undefined`-valued key: this import never clears (contract 3), so "absent" is the only
 *  way a field is left alone and there is nothing to disambiguate. */
export interface ObjectFieldsPatch {
  label?: string;
  summary?: string;
  rights?: string;
  requiredStatement?: { label: string; value: string };
  metadata?: MetadataEntry[];
}

/** One planned change, in the curator's words — what the preview table shows. */
export interface PlannedChange {
  /** The Archie field's display name, as the object's own editor says it ("Title", "Creator", "Licence"). */
  field: string;
  /** The stored value this would replace, absent when the field is empty today. */
  from?: string;
  to: string;
  /** Each value apart, when there are several: `to` alone cannot show if "a; b" is one tag or two. */
  values?: string[];
  /** How many values the item loses, when the cell has fewer of them than the item. The dialog must say it. */
  removes?: number;
  /** It takes the place of something that a person wrote. A title that is still the name of the file is not that. */
  replaces?: true;
}

export interface PlannedUpdate {
  /** The item's exhibit, in a list for the whole library. */
  slug?: string;
  /** The spreadsheet's own line number (header = line 1), so a report names a line the curator can find. */
  row: number;
  objectId: string;
  objectLabel: string;
  patch: ObjectFieldsPatch;
  changes: PlannedChange[];
}

/** Why a row is left out: it names no item, or more than one, or an item that other rows name too; it says the same as another
 *  row; Archie cannot prove which item it means; it does not say its folder; it has a license that is none; or it is about another exhibit or folder. */
export type Why = "none" | "unproven" | "unclear" | "repeated" | "same" | "place" | "license" | "other";
export interface LeftOut { row: number; why: Why; reason: string }

/** A row, by its name for the file and what it says, and the item that it can be about. */
export interface Unproven { row: number; name: string; says: string; objectId: string; slug?: string; label: string; source: string }

export interface MetadataImportPlan {
  updates: PlannedUpdate[];
  /** Rows that matched an object and asked for nothing it does not already say (contract 2). */
  unchanged: number;
  /** Every other row, with its line in the spreadsheet: `updates`, `unchanged` and these are all rows of the list. */
  skipped: LeftOut[];
  /** Tags of the list that took the spelling in use. */
  respelt?: Respelt[];
  /** One column says which rows are for this exhibit, by its name (`value`), or, without a `value`, by the folder of each item. */
  chosen?: { rows: number; others: number; column: string; value?: string; /** Its cells are the example beside each column. */ first: readonly string[] };
  /** The list says that its rows are about other folders or exhibits, and no row is about this one: their file names fit, but
   *  every camera makes an IMG_001. The updates are for a person who says that the rows are right all the same. */
  elsewhere?: { names: string[] };
  /** Rows that would change something, but Archie did not keep the exact name of the file. Left out, until the person takes
   *  them all (`ColumnMapping.takeUnproven`); this names them in both cases. */
  unproven?: Unproven[];
  /** Rows that were left out, because several different ones fit one item. */
  repeated?: { rows: number; items: number };
  /** Set when the FILE could not be read at all — no header, or a match column that isn't there. A
   *  refusal of this kind is not a row-level skip: no row could have been read either way. */
  refusal?: string;
}

// ---------------------------------------------------------------------------------------------
// Matching
// ---------------------------------------------------------------------------------------------

const lower = (s: string) => s.trim().toLowerCase();
const basename = (s: string) => s.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() ?? "";
const stripExt = (s: string) => s.replace(/\.[^./]+$/, "");

/** How storage writes a file name (`addObjectFromFile` in ingest-flows.ts), without capitals. */
const stored = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, "_").toLowerCase();
/** Of é as two signs storage makes "e_", and of é as one it makes "_". */
const storedForms = (name: string) => dedupe([stored(name.normalize("NFC")), stored(name.normalize("NFD"))]);
/** An ending has a letter in it: "Plate 1.25" and "St. Mary" have none. */
const ENDING = /\.(?=[a-z0-9]*[a-z])[a-z0-9]{2,5}$/i;
const kindOf = (name: string) => mimeFromName(name).split("/")[0]!;
/** The ids of each key. The keys of one item follow each other. */
function mapped(entries: readonly [string, string][]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const [key, id] of entries) {
    const at = m.get(key);
    if (key === "" || at?.at(-1) === id) continue;
    if (at) at.push(id); else m.set(key, [id]);
  }
  return m;
}

/** The name that a file has in an address or in storage. */
function fileIn(source: string): string {
  const name = basename(source);
  if (!isHttpUrl(source)) return source.split("/").at(-1)!;
  try { return decodeURIComponent(name); } catch { return name; }
}

/** Names as they are compared: a Mac writes é as two signs and most others as one, and capitals do not count. */
const alike = (name: string) => name.normalize("NFC").toLowerCase();
/** Storage writes such a name as it is. */
const isPlain = (name: string) => !/[^a-zA-Z0-9._-]/.test(name);

/** Storage puts an id before the name of a file. A copy of an item has a new id, and its file keeps the old one. */
const withoutId = (o: ImportObject, name: string): string =>
  name.startsWith(`${o.id}-`) ? name.slice(o.id.length + 1) : name.replace(/^[0-9A-HJKMNP-TV-Z]{26}-/, "");

/** A file in a copy for others has only the id of an item (`publicNames` in render-core). */
const NEUTRAL = /^[0-9A-HJKMNP-TV-Z]{26}(?:\.r[123])?(?:\.\w+)?$/;

/** What storage calls the file as it came in; Archie keeps that one where it turned the photo. */
const firstStored = (o: ImportObject) => withoutId(o, fileIn(o.originalName ?? o.provenance?.originalName ?? o.source));

/**
 * The name of the file as the author had it. An item that came in before Archie kept that (`fileName`) can still have it as
 * its title. Without either, all that is left is what storage wrote, and `exact` is false: each "_" in it can be anything.
 */
function ownFileName(o: ImportObject): { name: string; exact: boolean } {
  if (o.fileName) return { name: o.fileName, exact: true };
  const name = firstStored(o);
  if (isHttpUrl(o.source)) return { name, exact: true };
  const written = o.label + name.slice(stripExt(name).length);
  return written.replace(/[^a-zA-Z0-9._-]/g, "_") === name ? { name: written, exact: true } : { name, exact: !name.includes("_") };
}

/**
 * The items by the name of their file. The title does not count: people change it, also to the name of another file.
 *
 * A file can have two names. The first is that of the file as it came in. The other is that of the picture that Archie made
 * from it. A TIFF that came in before Archie kept file names has only the second one: it became a .webp.
 *
 * Where the exact name is not known, a cell in plain letters is compared with what storage wrote. A cell with any other
 * sign can be about that item or about one that is not here ("Процесс 1.jpg" and "Свадьба 1.jpg" are one name in storage),
 * so that answer is `unproven`, and only a person can say if it is right.
 */
function filesByName(objects: readonly ImportObject[], idOf: (o: ImportObject) => string): (cell: string) => Named {
  const files = objects.map((o) => {
    const source = fileIn(o.source), { name, exact } = ownFileName(o), now = withoutId(o, source);
    return {
      id: idOf(o), label: o.label.normalize("NFC"), web: isHttpUrl(o.source), exact,
      kept: [source, fileIn(o.originalName ?? o.provenance?.originalName ?? o.source)],
      first: alike(name), now: alike(exact ? stripExt(name) + now.slice(stripExt(now).length) : now),
    };
  });
  type File = (typeof files)[number];
  const by = (keys: (f: File) => string[]) => mapped(files.flatMap((f) => keys(f).map((k): [string, string] => [k, f.id])));
  const first = by((f) => [f.first]), now = by((f) => [f.now, ...f.kept.map(alike)]), stems = by((f) => [stripExt(f.first), stripExt(f.now)]);
  // An item from the web can have no file name at all, or one that says nothing ("info.json"): then its title is its name.
  const web = files.filter((f) => f.web), titles = mapped(web.map((f) => [lower(f.label), f.id])), titleStems = mapped(web.map((f) => [lower(f.label.replace(ENDING, "")), f.id]));
  const kinds = new Map(files.map((f) => [f.id, kindOf(f.now)])), inexact = new Set(files.flatMap((f) => (f.exact ? [] : [f.id])));

  return (cell) => {
    const file = isHttpUrl(cell) ? fileIn(cell) : cell.split(/[\\/]/).at(-1)!, stem = file.replace(ENDING, ""), title = cell.normalize("NFC");
    const find = (m: ReadonlyMap<string, string[]>, names: readonly string[]) => dedupe(names.flatMap((n) => m.get(n) ?? []));
    const kind = stem === file ? "" : kindOf(file);
    /** By the whole name, then without the ending. `forms`: how a name is written where it is looked for. */
    const looks = (forms: (name: string) => string[]) => [
      () => find(first, forms(file)),
      () => find(now, [...forms(file), ...(/\.tiff?$/i.test(file) ? forms(`${stem}.webp`) : [])]),
      () => find(stems, forms(file)),
      () => find(stems, forms(stem)).filter((id) => !kind || !kinds.get(id) || kinds.get(id) === kind), // a film is not a photo
    ];
    const byName = looks((name) => [alike(name)]);
    for (const [i, look] of byName.entries()) { const ids = look(); if (ids.length > 0) return { ids, ...(i === byName.length - 1 ? { unsure: true } : {}) }; }
    // Before the titles: an item from the web must not take the row of a file without a word.
    if (!isPlain(file)) for (const look of looks(storedForms)) { const ids = look().filter((id) => inexact.has(id)); if (ids.length > 0) return { ids, unproven: true }; }
    for (const ids of [find(titles, [lower(title)]), find(titleStems, [lower(title), lower(stem.normalize("NFC"))])]) if (ids.length > 0) return { ids, unsure: true };
    return { ids: [] };
  };
}

/** The title is still what an import made of the file. */
function isFileName(o: ImportObject): boolean {
  if (o.fileName && [o.fileName, stripExt(o.fileName)].some((n) => alike(n) === alike(o.label))) return true;
  const title = stored(o.label), names = [o.source, o.originalName ?? o.provenance?.originalName ?? ""].map((s) => stored(withoutId(o, fileIn(s))));
  return o.label === "Untitled object" || names.some((n) => n !== "" && (title === n || title === stripExt(n)));
}

function dedupe(xs: string[]): string[] {
  return [...new Set(xs)];
}

/** The values that an item has for one property, in order. A blank entry is not one: a cell cannot show it. */
const valuesOf = (entries: readonly MetadataEntry[] | undefined, property: string): string[] =>
  (entries ?? []).filter((e) => e.property === property && e.value.trim() !== "").map((e) => plain(e.value));

/** What a cell can hold of a value: a spreadsheet program changes line ends, and a cell is read without the space around it. */
const plain = (s: string) => s.replace(/\r\n?/g, "\n").trim();

/**
 * Several values in one cell: `harbour | boats`. A stroke inside a value is written `\\|`, so it is not read as the next value,
 * and so each backslash directly before a stroke is doubled.
 */
export const joinValues = (values: readonly string[]): string => values.map((v) => v.replace(/(\\*)\|/g, "$1$1\\|")).join(" | ");

/** The inverse of {@link joinValues}. */
export function splitValues(cell: string): string[] {
  const values = [""];
  for (const part of cell.split(/(\\*\|)/)) {
    if (!part.endsWith("|")) { values[values.length - 1] += part; continue; }
    const backslashes = part.length - 1;
    values[values.length - 1] += "\\".repeat(backslashes >> 1);
    if (backslashes % 2) values[values.length - 1] += "|";
    else values.push("");
  }
  return values.map(plain).filter((v) => v !== "");
}

/** `unsure`: it fits when no other row names the item better, as "a.jpg" for the file a.png. `unproven`: only a person can
 *  say if it fits, because Archie did not keep the exact name of the file. */
export type MatchResult =
  | { kind: "one"; objectId: string; unsure?: true; unproven?: true }
  | { kind: "none" }
  | { kind: "ambiguous"; ids: readonly string[] };
export interface Named { ids: readonly string[]; unsure?: true; unproven?: true }
/** How well a name fits: 0 is sure. */
export const doubtOf = ({ unsure, unproven }: { unsure?: true; unproven?: true }): number => (unproven ? 2 : unsure ? 1 : 0);

/** An index built once per import, so matching N rows against M objects stays O(N + M) rather than O(N·M)
 *  — a 1,000-row sheet against a 1,000-object exhibit is the case this feature exists for. */
export interface MatchIndex { find: (cell: string) => Named }

export function buildMatchIndex(objects: readonly ImportObject[], key: MatchKey, idOf = (o: ImportObject) => o.id): MatchIndex {
  if (key === "filename") {
    const find = filesByName(objects, idOf);
    return { find: (cell) => (cell.trim() === "" ? { ids: [] } : find(cell.trim())) };
  }
  const keysOf = (o: ImportObject) => (key === "archieId" ? [o.id] : key === "path" ? [o.source, o.source.replace(/^\.\//, "")] : valuesOf(o.metadata, "dcterms:identifier"));
  const index = mapped(objects.flatMap((o) => keysOf(o).map((k): [string, string] => [lower(k), idOf(o)])));
  return {
    find: (cell) => {
      for (const c of [cell, ...(key === "identifier" ? splitValues(cell) : [])]) { const ids = index.get(lower(c)); if (ids) return { ids }; }
      return { ids: [] };
    },
  };
}

export const matchRow = (index: MatchIndex, cell: string): MatchResult => matchOf(index.find(cell));
export const matchOf = ({ ids, unsure, unproven }: Named): MatchResult =>
  ids.length === 0 ? { kind: "none" } : ids.length > 1 ? { kind: "ambiguous", ids } : { kind: "one", objectId: ids[0]!, ...(unsure ? { unsure } : {}), ...(unproven ? { unproven } : {}) };

// ---------------------------------------------------------------------------------------------
// Values
// ---------------------------------------------------------------------------------------------

/** Accept a license cell. A URI passes through; a curator-facing label from the approved picker
 *  (`LICENSES`, iiif/rights.ts:26) resolves to its URI, because "CC BY 4.0" is what a spreadsheet
 *  actually holds. Anything else is refused — `rights` is an IIIF MUST-be-a-URI slot, and quietly
 *  storing "Public domain, we think" there would publish a broken rights statement. */
export function resolveLicense(cell: string): string | undefined {
  const v = cell.trim();
  if (v === "") return undefined;
  if (/^cc-?0(?: 1\.0)?$/i.test(v)) return "http://creativecommons.org/publicdomain/zero/1.0/"; // its label in the picker is longer than its name
  const byUri = LICENSES.find((l) => l.uri !== "" && l.uri.toLowerCase() === v.toLowerCase());
  if (byUri) return byUri.uri;
  const byLabel = LICENSES.find((l) => l.uri !== "" && l.label.toLowerCase() === v.toLowerCase());
  if (byLabel) return byLabel.uri;
  return isHttpUrl(v) && !/\s/.test(v) ? v : undefined;
}

/** The display name a preview/report uses for a target. These are the words the object's own editor
 *  uses — Title / Description (DetailsEditor.svelte:143,148), Licence / Attribution / credit
 *  (RightsEditor.svelte:50,60) — so one field is not named two things across two surfaces. */
export function targetLabel(target: Exclude<FieldTarget, { kind: "ignore" }>): string {
  if (target.kind === "native") {
    return target.field === "label" ? "Title"
      : target.field === "summary" ? "Description"
      : target.field === "rights" ? "Licence"
      : "Attribution / credit";
  }
  return editLabelOf(target.property) ?? target.property.slice("dcterms:".length);
}

// ---------------------------------------------------------------------------------------------
// The mapping STEP's dropdown encoding, unit-tested beside the model it encodes; the component
// consumes it through the generic string grid in column-mapper.ts
// ---------------------------------------------------------------------------------------------

/** A dropdown's value is a string, so a FieldTarget round-trips through one: "" = ignore,
 *  "native:label", "dcterms:creator". */
export function fieldTargetValue(t: FieldTarget | undefined): string {
  if (!t || t.kind === "ignore") return "";
  return t.kind === "native" ? `native:${t.field}` : t.property;
}

/** The inverse of {@link fieldTargetValue}. */
export function parseFieldTargetValue(v: string): FieldTarget {
  if (v === "") return { kind: "ignore" };
  if (v.startsWith("native:")) return { kind: "native", field: v.slice("native:".length) as NativeField };
  return { kind: "dcterms", property: v };
}

/** The Dublin Core run of the field dropdown: every DCTERMS property that does NOT collide with a
 *  native field (model/dcterms.ts METADATA_EXCLUDED_PROPERTIES — offering "dcterms:title" beside
 *  "Title" would publish two disagreeing titles). */
export function dctermsFieldOptions(): { property: string; label: string }[] {
  return DCTERMS_PROPERTIES.filter((p) => !METADATA_EXCLUDED_PROPERTIES.has(p.property)).map(({ property }) => ({ property, label: targetLabel({ kind: "dcterms", property }) }));
}

/**
 * Merge the mapped dcterms values into an object's existing `metadata` array.
 *
 * The rules, and each one is load-bearing for a different contract:
 *  - An entry whose property is NOT mapped is carried through untouched, in place. That is contract 1 at
 *    the array level: mapping "Creator" must not disturb a verbatim entry a IIIF import left behind.
 *  - A cell says ALL the values of its property, so the item then has exactly those, in that order. A second run
 *    finds them equal, and changes nothing (contract 2). Who has fewer values after it is told so: `PlannedChange.removes`.
 *  - Values take the places that the property has already, and more of them follow the last, so display order survives.
 *    A value that stays keeps its entry, with its own label; a changed one takes the entry that has no value now.
 *  - Two columns for one property add up. A value that an earlier column gave is not given twice.
 *  - A property the item does not have appends, in mapping order.
 *  - A BLANK incoming cell contributes nothing at all: the existing entries stay (contract 3).
 *
 * `incoming` has the cells as they are. Returns the merged array, or `undefined` when nothing about it would change: the
 * caller omits the key.
 */
export function mergeMetadata(
  existing: readonly MetadataEntry[] | undefined,
  incoming: readonly { property: string; value: string }[],
): MetadataEntry[] | undefined {
  const wanted = new Map<string, string[]>();
  for (const { property, value } of incoming) {
    const before = wanted.get(property) ?? [];
    const values = splitValues(value).filter((v) => !before.includes(v));
    if (values.length > 0) wanted.set(property, [...before, ...values]);
  }
  let out: MetadataEntry[] | undefined;
  for (const [property, values] of wanted) {
    // Compared without repeats: to drop a double that the list does not speak of is not the work of an import.
    if (sameValues(dedupe(valuesOf(existing, property)), dedupe(values))) continue;
    out = withValues(out ?? existing ?? [], property, values);
  }
  return out;
}

const sameValues = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i]);

function withValues(entries: readonly MetadataEntry[], property: string, values: readonly string[]): MetadataEntry[] {
  const mine = entries.filter((e) => e.property === property);
  const free = [...mine];
  const kept = values.map((v) => {
    const at = free.findIndex((e) => plain(e.value) === v);
    return at < 0 ? undefined : free.splice(at, 1)[0];
  });
  const next = values.map((value, i) => kept[i] ?? { ...(free.shift() ?? mine.at(-1)), property, value });
  let places = mine.length;
  const out = entries.flatMap((e) => (e.property !== property ? [e] : next.splice(0, --places === 0 ? next.length : 1)));
  return [...out, ...next];
}

// ---------------------------------------------------------------------------------------------
// The planner
// ---------------------------------------------------------------------------------------------

/** Guess a target for each header cell, so the mapping step opens filled in rather than blank. Wrong
 *  guesses are cheap (the curator is looking straight at them in a dropdown); a blank grid over
 *  twenty columns is not. A header that maps to an EXCLUDED dcterms property is routed to its NATIVE
 *  twin — "Title" means `label` here, never `dcterms:title` (model/dcterms.ts:134-140). */
export function suggestMapping(header: readonly string[]): FieldTarget[] {
  return header.map((raw) => {
    const h = lower(raw);
    if (h === "") return { kind: "ignore" } as const;
    if (/^(title|object title|item title|name)$/.test(h)) return { kind: "native", field: "label" } as const;
    if (/^(description|summary|caption|abstract|notes?)$/.test(h)) return { kind: "native", field: "summary" } as const;
    if (/^(rights|license|licence|rights statement)$/.test(h)) return { kind: "native", field: "rights" } as const;
    if (/^(credit|attribution|credit line|courtesy)$/.test(h)) return { kind: "native", field: "credit" } as const;
    const property = matchDctermsProperty(raw) ?? everydayProperty(h, header);
    if (property && !METADATA_EXCLUDED_PROPERTIES.has(property)) return { kind: "dcterms", property } as const;
    return { kind: "ignore" } as const;
  });
}

const EVERYDAY_DATE = /^(date[ _](taken|made|of (the )?(photo|photograph|picture|image|item))|(photo|picture|image)[ _]date|taken( on)?|when|year)$/;
/** What people call a column in a list of their own. A second date column would give each item two dates, so it is left alone. */
function everydayProperty(name: string, header: readonly string[]): "dcterms:date" | "dcterms:subject" | undefined {
  if (/^(tags?|keyword|subjects|topics)$/.test(name)) return "dcterms:subject";
  if (!EVERYDAY_DATE.test(name)) return undefined;
  const dates = header.map(lower).filter((h) => h === "date" || EVERYDAY_DATE.test(h));
  return (dates.includes("date") ? "date" : dates[0]) === name ? "dcterms:date" : undefined;
}

/**
 * The signs that can stand between the tags of one cell. `first` is the one to begin with: a semicolon has hardly another use
 * in a tag, but a comma has ("Churches, Medieval"), so that one is only offered. Null when there is nothing to ask: the list
 * uses `|`, which always splits, or each cell has one tag.
 * Prior art: Tropy splits typed tags at ; and , only when the person asks for it (tag/adder.js); Omeka's CSV Import and
 * OpenRefine ask for the sign.
 */
export function tagSeparatorsIn(rows: readonly (readonly string[])[], targets: readonly FieldTarget[]): { found: TagSeparator[]; first: TagSeparator; example: string } | null {
  const cells = rows.slice(1).flatMap((row) => row.filter((_, i) => isTags(targets[i])));
  if (cells.some((c) => c.includes("|"))) return null;
  const found = ([";", ","] as const).filter((sign) => cells.some((c) => splitAt(c, sign).length > 1));
  return found.length === 0 ? null : { found, first: found[0] === ";" ? ";" : "", example: cells.find((c) => splitAt(c, found[0]!).length > 1)!.trim() };
}
/** The cells of tags that have a comma and no semicolon. In a list that uses semicolons each is one tag ("Hession, Tom"),
 *  until the person says that they are several. */
export const tagsWithComma = (rows: readonly (readonly string[])[], targets: readonly FieldTarget[]): string[] =>
  rows.slice(1).flatMap((row) => row.filter((c, i) => isTags(targets[i]) && !c.includes(";") && splitAt(c, ",").length > 1)).map((c) => c.trim());
const isTags = (t: FieldTarget | undefined) => t?.kind === "dcterms" && t.property === "dcterms:subject";
export const splitAt = (cell: string, sign: TagSeparator): string[] => (sign === "" ? [cell] : cell.split(sign === ";" || (sign === ";," && cell.includes(";")) ? ";" : COMMA)).map(plain).filter((v) => v !== "");

/** The column a match key would most likely live in, or -1. Same reasoning as {@link suggestMapping}. */
export function suggestMatchColumn(header: readonly string[], key: MatchKey): number {
  const wants: Record<MatchKey, RegExp> = {
    archieId: /^(archie[ _]?id|archie item id)$/,
    filename: /^(file ?name|file|image|image file|filename\.ext)$/,
    path: /^(path|file ?path|relative path|location)$/,
    identifier: /^(identifier|accession|accession no\.?|accession number|call number|object number|id)$/,
  };
  return header.findIndex((h) => wants[key].test(lower(h)));
}

/**
 * The column with the names of the files, when it can be the Identifier too, or -1. An archive finds a photo by its number,
 * and that is often the name of its file. It is offered and never chosen for the person: visitors see an Identifier, and the
 * name of a file is for the author only.
 */
export function identifierOffer(header: readonly string[], targets: readonly FieldTarget[]): number {
  const at = suggestMatchColumn(header, "filename"), isIt = (t: FieldTarget | undefined) => t?.kind === "dcterms" && t.property === "dcterms:identifier";
  return at >= 0 && (targets[at]?.kind === "ignore" || isIt(targets[at])) && !targets.some((t, i) => i !== at && isIt(t)) ? at : -1;
}

/** Everything the planner needs about the exhibit. */
export interface MetadataImportContext {
  objects: readonly ImportObject[];
  /** To find the rows of this exhibit in a list of the whole archive. */
  exhibit?: { title: string; slug: string };
  /** The other exhibits of the library: a column that names them says what its rows are about. */
  others?: readonly { title: string; slug: string }[];
  /** Lines above the header, such as the name of the list, so that a report names the line that the person sees. */
  above?: number;
}

/**
 * Plan an import: parse, match every row, and compute one MINIMAL keyed patch per matched object.
 *
 * The plan is data, not an effect — the dialog previews `updates[0..5]` before anything is written, and
 * the host then applies each `patch` through `lib.patchObjects`. Nothing here touches the store, which is
 * what makes preview-before-commit (Archie-3754, required) a property of the design rather than a promise.
 */
export function planMetadataImport(source: string | readonly (readonly string[])[], mapping: ColumnMapping, ctx: MetadataImportContext): MetadataImportPlan {
  const read = readList(source, mapping, buildMatchIndex(ctx.objects, mapping.matchKey), ctx.above);
  if ("refusal" in read) return { updates: [], unchanged: 0, skipped: [], refusal: read.refusal };
  const { header, rows: all } = read;
  const own = rowsByFolder(all, header, mapping, ctx) ?? rowsOfExhibit(all, header, mapping, ctx.exhibit);
  const plan = applyRows(own, new Map(ctx.objects.map((o) => [o.id, o])), mapping);
  const elsewhere = own.chosen || mapping.matchKey !== "filename" ? [] : namesElsewhere(all, changingRows(all, plan.updates), header, mapping.matchColumn, ctx.others ?? []);
  return {
    ...plan,
    ...(elsewhere.length > 0 ? { elsewhere: { names: elsewhere } } : {}),
    ...(own.chosen && (own.chosen.others > 0 || own.chosen.value === undefined) ? { chosen: own.chosen } : {}),
  };
}

/** The rows of a list, each with the item that it names by the match column alone. */
export function readList(source: string | readonly (readonly string[])[], mapping: ColumnMapping, index: MatchIndex, above = 0): { header: readonly string[]; rows: ListRow[] } | { refusal: string } {
  const rows = typeof source === "string" ? parseCsv(source) : source;
  if (rows.length === 0) return { refusal: "That file is empty." };
  const header = rows[0]!;
  if (mapping.matchColumn < 0 || mapping.matchColumn >= header.length) {
    return { refusal: "Pick the column that says which item each row is about." };
  }
  if (!mapping.targets.some((t) => t.kind !== "ignore")) return { refusal: "Point at least one column at a field before importing." };

  const all: ListRow[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r]!;
    if (cells.every((c) => c.trim() === "")) continue; // an empty line in the sheet
    all.push({ line: r + 1 + above, cells, match: matchRow(index, cells[mapping.matchColumn] ?? "") });
  }
  return { header, rows: all };
}

export function changingRows(rows: readonly ListRow[], updates: readonly PlannedUpdate[]): ListRow[] {
  const lines = new Set(updates.map((u) => u.row));
  return rows.filter((row) => lines.has(row.line));
}

/** What these rows change in the items, by the ids that their matches have. `unfit` says why a row has no item, or more
 *  than one, where the caller knows more than the name. */
export function applyRows(own: OwnRows, byId: ReadonlyMap<string, ImportObject>, mapping: ColumnMapping, unfit?: (row: ListRow) => string | undefined): Pick<MetadataImportPlan, "updates" | "unchanged" | "skipped" | "unproven" | "repeated" | "respelt"> {
  const targets = mapping.targets;
  const updates: PlannedUpdate[] = [];
  const skipped = [...own.skipped];
  let unchanged = 0;
  const respelt: Respelt[] = [], unproven: Unproven[] = [], spelling = spellingIn(tagsInUse([...byId.values()]));

  // A name that comes twice says nothing: camera names are the same in every folder, and the first row is as likely to be
  // the wrong one. Rows that say the same are one row.
  const said = (row: ListRow) => JSON.stringify(targets.map((t, i) => (t.kind === "ignore" ? "" : (row.cells[i] ?? "").trim())));
  const repeated = { rows: 0, items: 0 };
  /** The files that these rows name. Two of them can fit one item, and then the list has no name twice. */
  const fileNames = (group: readonly ListRow[]) => [...new Map(group.map((g) => { const name = (g.cells[mapping.matchColumn] ?? "").trim().split(/[\\/]/).at(-1)!; return [alike(name), name]; })).values()];
  const fits = byItem(own.rows), nameless = mapping.matchKey === "filename" && [...byId.values()].some((o) => !o.fileName && NEUTRAL.test(fileIn(o.source)));
  for (const [id, group] of fits) {
    if (new Set(group.map(said)).size === 1) fits.set(id, group.slice(0, 1));
    else if (fileNames(group).length === 1 || rowDoubt(group[0]!) === 0) { repeated.rows += group.length; repeated.items++; }
  }

  for (const row of own.rows) {
    const { line, match } = row;
    const cell = (i: number) => (row.cells[i] ?? "").trim();
    const name = cell(mapping.matchColumn);
    if (match.kind === "none" || (match.kind === "one" && doubtOf(match) > rowDoubt(fits.get(match.objectId)![0]!))) {
      skipped.push({ row: line, why: "none", reason: name === "" ? "no item named in the match column" : unfit?.(row) ?? `no item matches “${name}”${nameless ? `. This library was opened from a copy for visitors, and such a copy has no file names` : ""}` });
      continue;
    }
    if (match.kind === "ambiguous") {
      skipped.push({ row: line, why: "unclear", reason: unfit?.(row) ?? unclearName(name, match.ids.map((id) => byId.get(id)!)) });
      continue;
    }
    const object = byId.get(match.objectId)!, group = fits.get(match.objectId)!;
    if (group.length > 1) {
      const names = fileNames(group);
      if (names.length > 1 && doubtOf(match) > 0) {
        const which = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names, said = which.map((n, i) => (i === 3 ? n : `“${n}”`));
        skipped.push({ row: line, why: match.unproven ? "unproven" : "unclear", reason: `${said.slice(0, -1).join(", ")} and ${said.at(-1)} can ${names.length === 2 ? "both" : "all"} be “${object.label}”${match.unproven ? `, because ${NOT_KEPT}` : ""}` });
        continue;
      }
      const lines = group.map((g) => g.line), few = lines.slice(0, 3);
      skipped.push({ row: line, why: "repeated", reason: `“${name}” is in the list ${lines.length} times (lines ${lines.length > 3 ? `${few.join(", ")}, …` : `${few.slice(0, -1).join(", ")} and ${few.at(-1)}`})` });
      continue;
    }
    if (group[0] !== row) { skipped.push({ row: line, why: "same", reason: `says the same as line ${group[0]!.line}` }); continue; }

    const changed: Respelt[] = [];
    const built = buildObjectPatch(object, targets, cell, mapping.tagSeparator ?? "", (tag) => { const to = spelling(tag); if (to !== tag) changed.push({ from: tag, to }); return to; });
    if (built.error) { skipped.push({ row: line, why: "license", reason: built.error }); continue; }
    if (built.changes.length === 0) { unchanged++; continue; }
    if (match.unproven) {
      unproven.push({ row: line, name, says: built.changes[0]!.to, objectId: match.objectId, label: object.label, source: object.source });
      if (!mapping.takeUnproven) { skipped.push({ row: line, why: "unproven", reason: `“${name}” may be “${object.label}”, but ${NOT_KEPT}` }); continue; }
    }
    respelt.push(...changed);
    updates.push({ row: line, objectId: match.objectId, objectLabel: object.label, patch: built.patch, changes: built.changes });
  }

  skipped.sort((a, b) => a.row - b.row);
  return { updates, unchanged, skipped, ...(unproven.length > 0 ? { unproven } : {}), ...(repeated.rows > 0 ? { repeated } : {}), ...(respelt.length > 0 ? { respelt } : {}) };
}

const NOT_KEPT = "Archie did not keep the exact file name";

/** Two files can have one name in storage: "scan 1.jpg" and "scan_1.jpg". Then no ending and no title helps, so both are named. */
export function unclearName(name: string, items: readonly ImportObject[]): string {
  const one = new Set(items.map((o) => `${folderOf(o)}/${stored(firstStored(o))}`)).size === 1 && items.some((o) => !ownFileName(o).exact);
  if (one && !isHttpUrl(items[0]!.source)) return `“${name}” can be ${items.map((o) => `“${o.label}”`).join(" or ")}: Archie keeps ${items.length === 2 ? "both" : "these"} files under one name`;
  return `“${name}” matches ${items.length} items — pick a column that names each one once`;
}

export interface ListRow { line: number; cells: readonly string[]; match: MatchResult }
/** The rows to use, and those that a rule left out with a reason. */
export interface OwnRows { rows: ListRow[]; skipped: MetadataImportPlan["skipped"]; chosen?: NonNullable<MetadataImportPlan["chosen"]> }

const rowDoubt = ({ match }: ListRow) => (match.kind === "one" ? doubtOf(match) : 0);
/** The rows of each item: those that name it surely, or without them those that name it best. */
export function byItem(rows: readonly ListRow[]): Map<string, ListRow[]> {
  const groups = new Map<string, ListRow[]>();
  for (const row of rows) {
    if (row.match.kind !== "one") continue;
    const group = groups.get(row.match.objectId);
    if (group) group.push(row); else groups.set(row.match.objectId, [row]);
  }
  for (const [id, group] of groups) {
    const least = group.reduce((n, row) => Math.min(n, rowDoubt(row)), 2);
    groups.set(id, group.filter((row) => rowDoubt(row) === least));
  }
  return groups;
}

const FOLDER_COLUMN = /^(sub)?(folder|exhibit|exhibition|collection|album|directory|box|series|path|file ?path|location)([ _]name)?$/;
/** What stands before a file name is a folder too. */
export const foldersFirst = (header: readonly string[], matchColumn: number) => header.map((h, i) => ({ i, name: h.trim() || `Column ${i + 1}`, folder: FOLDER_COLUMN.test(lower(h)) || i === matchColumn })).sort((a, b) => Number(b.folder) - Number(a.folder));
const isExhibit = (cell: string, exhibit: { title: string; slug: string }) => (lower(cell) !== "" && lower(cell) === lower(exhibit.title)) || addressesOf(cell).includes(exhibit.slug);
export const twice = (rows: readonly ListRow[]) => [...byItem(rows).values()].some((g) => g.length > 1);

/** A folder's path as one word to compare: no capitals, and a space, "-" and "_" are the same. A Mac writes é as two signs. */
export const folderKey = (path: string) => path.normalize("NFC").split(/[\\/]/).map((part) => lower(part).replace(/[\s_-]+/g, " ").trim()).filter((part) => part !== "").join("/");
export const folderOf = (o: ImportObject) => folderKey(o.metadata?.find((m) => m.label === "Folder")?.value ?? "");

/**
 * The rows of an exhibit that was made from a folder of folders: camera names come twice in it, but the folder and the file
 * name together say which item. Used when a column agrees with the "Folder" of the items; null when none does. An item that
 * has no folder gets only a row that has none, or that names the exhibit.
 */
function rowsByFolder(all: readonly ListRow[], header: readonly string[], mapping: ColumnMapping, { objects, exhibit }: MetadataImportContext): OwnRows | null {
  if (mapping.matchKey !== "filename" && mapping.matchKey !== "identifier") return null;
  const byFolder = new Map<string, ImportObject[]>();
  for (const o of objects) { const f = folderOf(o), some = byFolder.get(f); if (some) some.push(o); else byFolder.set(f, [o]); }
  const folders = [...byFolder.keys()].filter((f) => f !== "");
  if (folders.length === 0) return null;
  const indexes = new Map([...byFolder].map(([f, some]) => [f, buildMatchIndex(some, mapping.matchKey)]));
  const repeats = twice(all) || all.some((row) => row.match.kind === "ambiguous");

  for (const { i, name, folder } of foldersFirst(header, mapping.matchColumn)) {
    if (!folder && !repeats) break;
    const inName = i === mapping.matchColumn;
    const fileOf = (row: ListRow) => {
      const cell = row.cells[mapping.matchColumn] ?? "";
      return mapping.matchKey === "filename" ? cell.split(/[\\/]/).at(-1)! : cell;
    };
    const pathOf = (row: ListRow) => {
      const path = (row.cells[i] ?? "").split(/[\\/]/);
      const withFile = inName || (path.length > 1 && lower(path.at(-1)!) === lower(fileOf(row)));
      return folderKey((withFile ? path.slice(0, -1) : path).join("/"));
    };
    const place = placeFolders(new Set(all.map(pathOf)), folders, exhibit);

    const rows: ListRow[] = [], skipped: OwnRows["skipped"] = [];
    let first: ListRow | undefined, others = 0;
    for (const row of all) {
      const path = pathOf(row), at = place(path);
      if (at === undefined || (at === "" && path !== "" && !indexes.has(""))) { others++; skipped.push({ row: row.line, why: "other", reason: `no item here is from “${(row.cells[i] ?? "").trim()}”` }); continue; }
      if (at === null) { skipped.push({ row: row.line, why: "unclear", reason: `“${(row.cells[i] ?? "").trim()}” can be more than one folder` }); continue; }
      const index = indexes.get(at);
      const match: MatchResult = index ? matchRow(index, fileOf(row)) : { kind: "none" };
      if (match.kind === "none" && path === "" && !inName) { skipped.push({ row: row.line, why: "place", reason: `“${name}” is empty` }); continue; }
      rows.push({ ...row, match });
      if (at !== "" && match.kind === "one") first ??= row;
    }
    if (!first || (!folder && twice(rows))) continue;
    return { rows, skipped, chosen: { rows: rows.length, others, column: name, first: first.cells } };
  }
  return null;
}

/**
 * Which folder of the items a folder of the list is: the same path, or one is the end of the other ("D:/Scans/1922" and
 * "1922"). "" is an item without a folder, undefined is no folder here, and null is more than one possible answer.
 */
function placeFolders(paths: ReadonlySet<string>, folders: readonly string[], exhibit: MetadataImportContext["exhibit"]): (path: string) => string | null | undefined {
  const fits = (path: string) => (folders.includes(path) ? [path] : path === "" ? [] : folders.filter((f) => f.endsWith(`/${path}`) || path.endsWith(`/${f}`)));
  const ofExhibit = (path: string) => exhibit !== undefined && path.split("/").some((part) => isExhibit(part, exhibit));
  const from = new Map<string, string[]>();
  for (const path of paths) for (const f of fits(path)) from.set(f, [...(from.get(f) ?? []), path]);
  return (path) => {
    if (path === "") return "";
    const here = fits(path);
    if (here.length > 1) return null;
    if (here.length === 0) return exhibit && isExhibit(path.split("/").at(-1)!, exhibit) ? "" : undefined;
    const rivals = from.get(here[0]!)!, sure = rivals.length === 1 ? rivals : rivals.includes(here[0]!) ? [here[0]!] : rivals.filter(ofExhibit);
    return sure.length !== 1 ? null : sure[0] === path ? here[0] : undefined;
  };
}

/**
 * The rows of this exhibit in a list of the whole archive: those where one column has its title or its address, alone or as a
 * part of a path. A column that is called a folder is always used, because a name that comes once can also be of another
 * folder. Any other column is used only when names come twice and it leaves each of them once: a tag can be the title too.
 * An id and a whole path name one item in the archive, so they need none of this.
 */
function rowsOfExhibit(rows: ListRow[], header: readonly string[], mapping: ColumnMapping, exhibit: MetadataImportContext["exhibit"]): OwnRows {
  const as = { rows, skipped: [] };
  if (!exhibit || (mapping.matchKey !== "filename" && mapping.matchKey !== "identifier")) return as;
  const names = (cell: string) => isExhibit(cell, exhibit);
  const repeats = twice(rows);
  for (const { i, name, folder } of foldersFirst(header, mapping.matchColumn)) {
    if (!folder && !repeats) break;
    const parts = (row: ListRow) => {
      const cell = (row.cells[i] ?? "").trim(), path = cell.split(/[\\/]/);
      return i === mapping.matchColumn ? path.slice(0, -1) : [cell, ...path]; // its last part is the file
    };
    const named = (row: ListRow) => parts(row).find(names);
    const mine = rows.filter((row) => named(row) !== undefined);
    if (mine.length === 0 || (!folder && (twice(mine) || byItem(mine).size === 0))) continue;
    const unnamed = rows.filter((row) => (i === mapping.matchColumn ? parts(row).length === 0 : (row.cells[i] ?? "").trim() === ""));
    const used = new Set(mine), silent = new Set(unnamed);
    const skipped = rows.filter((row) => !used.has(row)).map((row): LeftOut => {
      const cell = (row.cells[i] ?? "").trim();
      return !silent.has(row) ? { row: row.line, why: "other", reason: `“${cell}” is not this exhibit` }
        : { row: row.line, why: "place", reason: i === mapping.matchColumn && cell !== "" ? `“${cell}” has no folder before it` : `“${name}” is empty` };
    });
    return { rows: mine, skipped, chosen: { rows: mine.length, others: rows.length - mine.length - unnamed.length, column: name, value: named(mine[0]!)!.trim(), first: mine[0]!.cells } };
  }
  return as;
}

/**
 * What a list is about, when none of its rows is about this exhibit: the folders that `changing` rows name, or [] when no
 * column plainly names one. Plainly is a column that is called a folder, a folder before the file name, or a column where
 * every cell is another exhibit of this library. A column that only repeats a value is no sign: it can be the photographer.
 */
export function namesElsewhere(all: readonly ListRow[], changing: readonly ListRow[], header: readonly string[], matchColumn: number, others: readonly { title: string; slug: string }[]): string[] {
  const stem = (part: string) => lower(stripExt(part));
  for (const { i, folder } of foldersFirst(header, matchColumn)) {
    const cellOf = (row: ListRow) => (row.cells[i] ?? "").trim();
    const nameOf = (row: ListRow) => {
      const cell = cellOf(row), parts = cell.split(/[\\/]/).map((part) => part.trim());
      if (/^[a-z]+:\/\//i.test(cell) || (/^location/.test(lower(header[i]!)) && parts.length === 1)) return ""; // an address on the web, or a town
      if (i === matchColumn || stem(parts.at(-1)!) === stem((row.cells[matchColumn] ?? "").split(/[\\/]/).at(-1)!)) parts.pop();
      return parts.filter((part) => !/^(\.*|[a-z]:)$/i.test(part)).at(-1) ?? "";
    };
    const isOther = (cell: string) => others.some((o) => isExhibit(cell, o));
    if (!folder && !all.every((row) => cellOf(row) === "" || isOther(cellOf(row)))) continue;
    const names = dedupe(changing.map(folder ? nameOf : cellOf).filter((n) => n !== ""));
    if (names.length > 0) return names;
  }
  return [];
}

/**
 * One row → one keyed patch. Every branch here either adds a key BECAUSE a column was mapped to it and
 * its value differs, or adds nothing. There is no path that writes a whole `RightsFields`
 * (.claude/rules/metadata-rights-keyed-writebacks.md rule 2) and no path that writes a key from an
 * unmapped column — `patch-shape` in the suite asserts exactly that, over every target combination.
 */
function buildObjectPatch(
  object: ImportObject,
  targets: readonly FieldTarget[],
  cell: (i: number) => string,
  tagSeparator: TagSeparator,
  spelling: (tag: string) => string,
): { patch: ObjectFieldsPatch; changes: PlannedChange[]; error?: string } {
  const patch: ObjectFieldsPatch = {};
  const changes: PlannedChange[] = [];
  const dcIncoming: { property: string; value: string }[] = [];

  for (let c = 0; c < targets.length; c++) {
    const target = targets[c]!;
    if (target.kind === "ignore") continue;
    const value = cell(c);
    if (value === "") continue; // contract 3: a blank cell says nothing

    if (target.kind === "dcterms") {
      const whole = tagSeparator === "" || !isTags(target) || valuesOf(object.metadata, target.property).includes(plain(value)); // or a tag of the item would fall apart
      const said = whole ? value : joinValues(splitAt(value, tagSeparator));
      dcIncoming.push({ property: target.property, value: isTags(target) ? joinValues(dedupe(splitValues(said).map(spelling))) : said });
      continue;
    }

    switch (target.field) {
      case "label":
        if (plain(value) === plain(object.label)) break;
        patch.label = value;
        changes.push({ field: "Title", from: object.label, to: value, ...(object.label.trim() !== "" && !isFileName(object) ? { replaces: true } : {}) });
        break;
      case "summary":
        if (plain(value) === plain(object.summary ?? "")) break;
        patch.summary = value;
        changes.push({ field: "Description", ...(object.summary ? { from: object.summary, replaces: true } : {}), to: value });
        break;
      case "rights": {
        if (value === object.rights?.trim()) break; // what it has now is not a mistake of the list
        const uri = resolveLicense(value);
        // A row-level refusal, per csv-import's precedent: the license is unusable, so say which cell and
        // what a usable one looks like rather than storing a rights statement that is not a URI.
        if (!uri) return { patch, changes, error: `“${value}” isn’t a licence Archie can publish — use the URL of a licence, or one of the names in the licence picker` };
        if (uri === object.rights) break;
        patch.rights = uri;
        changes.push({ field: "Licence", ...(object.rights ? { from: object.rights, replaces: true } : {}), to: uri });
        break;
      }
      case "credit": {
        const current = object.requiredStatement;
        if (plain(current?.value ?? "") === plain(value)) break;
        // The label is PRESERVED when the object already carries a custom one — RightsEditor.setCredit's
        // idiom (RightsEditor.svelte:24-31), not BulkRightsDialog's uniform-stamp divergence: a per-row
        // import writes per-object values, so there is no uniformity argument for overwriting the label.
        patch.requiredStatement = { label: current?.label || DEFAULT_ATTRIBUTION_LABEL, value };
        changes.push({ field: "Attribution / credit", ...(current?.value ? { from: current.value, replaces: true } : {}), to: value });
        break;
      }
    }
  }

  const metadata = mergeMetadata(object.metadata, dcIncoming);
  if (metadata) {
    patch.metadata = metadata;
    for (const property of new Set(dcIncoming.map((d) => d.property))) {
      const [now, after] = [valuesOf(object.metadata, property), valuesOf(metadata, property)];
      if (sameValues(now, after)) continue;
      changes.push({
        field: targetLabel({ kind: "dcterms", property }),
        ...(now.length > 0 ? { from: now.join(" | ") } : {}),
        to: after.join(" | "),
        ...(after.length > 1 ? { values: after } : {}),
        ...(after.length < now.length ? { removes: now.length - after.length } : {}),
        ...(now.some((v) => !after.includes(v)) && after.some((v) => !now.includes(v)) ? { replaces: true } : {}),
      });
    }
  }
  // An empty change list is an empty patch, so what the preview shows is what the store is asked to write.
  return { patch, changes };
}

// ---------------------------------------------------------------------------------------------
// Door 2: the starter CSV
// ---------------------------------------------------------------------------------------------

/** The metadata template's columns, in order. `archie_id` first because it is what makes the round trip
 *  trivial — fill the sheet, add it back, match on Archie id, no guessing about filenames at all. */
export const METADATA_TEMPLATE_COLUMNS = [
  "archie_id", "filename", "title", "description", "creator", "date", "identifier", "subject", "type", "rights",
] as const;

/**
 * The export-fill-reimport door (Archie-3754: "BOTH DOORS SHIP IN V1") — a starter CSV seeded with THIS
 * exhibit's items and their CURRENT metadata, carrying Archie's own object ids. The on-ramp for an
 * institution with no existing catalogue: there is nothing to map columns from, so the sheet is Archie's
 * own shape and re-import matches on `archie_id`.
 *
 * Deliberately a SEPARATE file from `buildCsvTemplate` (csv-import.ts:54) rather than more columns on it.
 * That template's rows are NOTES — one row per annotation, repeating the object — while these are one row
 * per OBJECT. Folding them together would make a sheet whose rows mean two different things depending on
 * which columns are filled, which is precisely the shape institutional data gets mangled in.
 */
export function buildMetadataCsvTemplate(objects: readonly ImportObject[]): string {
  return csvOf([METADATA_TEMPLATE_COLUMNS, ...objects.map(templateRow)]);
}

export const csvOf = (rows: readonly (readonly string[])[]) => rows.map((row) => `${row.map(csvCell).join(",")}\n`).join("");

/** One item, in the order of METADATA_TEMPLATE_COLUMNS. */
export function templateRow(o: ImportObject): string[] {
  const dc = (property: string) => joinValues(valuesOf(o.metadata, `dcterms:${property}`));
  return [
    o.id, ownFileName(o).name, o.label, o.summary ?? "",
    dc("creator"), dc("date"), dc("identifier"), dc("subject"), dc("type"),
    o.rights ?? "",
  ];
}
