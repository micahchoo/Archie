// CSV → annotation bulk import (contributor-broadening ⑥, seed Archie-79c0; opt-in mapping Archie-96e6).
// Authors who live in Excel/Sheets annotate THERE and bulk-load the result — zero annotation-UI
// learning curve (the FromThePage/Transkribus final mile). One fixed, documented dialect, which for a
// CONFORMING header needs no mapping UI at all:
//
//   object,comment[,x,y,w,h][,tags][,reading]
//
//   object  — the object id (o1) OR its label (case-insensitive); blank = the current object
//   comment — the note body (markdown allowed) — REQUIRED
//   x,y,w,h — the region in image pixels (the same xywh the canvas draws) — OPTIONAL
//   tags    — optional, with spaces, | or commas (commas.ts) between them
//   reading — optional reading NAME or id (must already exist)
//
// Sub-cycle A required x,y,w,h on every row — but a spreadsheet author has the COMMENTS, not the
// pixels (Axis-14 gap: no surveyed repo imports coordinate-free annotations). Sub-cycle B makes the
// region OPTIONAL: a row with all four region cells blank/absent becomes a PENDING note — text held
// outside the annotation log until the author draws its box in the editor ("Place on image"). This keeps
// the log-boundary invariant intact (session.ts: no degenerate geometry ever enters the log) while
// letting the import carry pure text. A row that gives SOME-but-not-all of x,y,w,h (or a non-numeric
// one) is still an ERROR — skipped — because that's a malformed region, not an omitted one.
//
// DOM-free planner: the caller feeds `notes` to session.createNote (the seeds' own path) and stages
// `pending` in the editor's placement tray.

export interface CsvNotePlan {
  objectId: string;
  region: [number, number, number, number];
  comment: string;
  tags: string[];
  /** Resolved reading id (when the reading column matched). */
  reading?: string;
}

/** A note whose text arrived but whose region did not — staged for "Place on image".
 *  Same shape as CsvNotePlan minus `region` (assigned later by the drawn box). */
export interface CsvPendingNote {
  objectId: string;
  comment: string;
  tags: string[];
  reading?: string;
}

export interface CsvImportPlan {
  notes: CsvNotePlan[];
  /** Rows with text but no region — staged for editor placement (NOT imported to the log here). */
  pending: CsvPendingNote[];
  /** Per-row reasons, numbered as the SPREADSHEET shows them (header = line 1). */
  skipped: { row: number; reason: string }[];
}

/** A starter CSV the author downloads, fills in (Excel/Sheets), and adds back — the "fill in the blank"
 *  on-ramp. Header + example rows seeded with THIS exhibit's real object labels, demonstrating BOTH a
 *  coordinate-free row (→ "needs placement", drawn later with "Place on image") and a pixel-region row. Pure. */
export function buildCsvTemplate(objects: { id: string; label: string; mediaType?: string }[]): string {
  const images = objects.filter((o) => !o.mediaType); // regions/notes via CSV are image-only
  const header = "object,x,y,w,h,comment,tags,reading";
  const rows: string[] = [];
  const a = images[0];
  if (a) {
    rows.push(`${csvCell(a.label)},,,,,${csvCell("Leave x,y,w,h blank and draw the box later from the list To place")},,`);
    rows.push(`${csvCell(a.label)},100,100,400,300,${csvCell("Or give a pixel box if you already have one")},example tag,`);
  } else {
    // No image objects yet — still hand back a valid, fillable shape (blank object = the current item).
    rows.push(`,,,,,${csvCell("Leave the object blank to use the item you're viewing")},,`);
  }
  const b = images[1];
  if (b) rows.push(`${csvCell(b.label)},,,,,${csvCell("One row per note — the object column takes a label or an id like o2")},,`);
  return `${[header, ...rows].join("\n")}\n`;
}

/** Quote a cell for `parseCsv`, which breaks a row on a lone CR as well as LF. */
export const csvCell = (s: string) => (/[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);

/** What separates the columns: a comma, a semicolon (Excel's own CSV where a comma is the decimal sign), or a tab
 *  (what a table is when it is copied). The one that cuts the most rows into the same number of cells; of two equal
 *  ones, the one with more columns. PapaParse's `guessDelimiter` weighs the same two things. */
export function guessDelimiter(text: string): string {
  let best = ",", bestFit = 0, bestWidth = 1;
  for (const delimiter of [",", ";", "\t"]) {
    const widths = parseCsv(text, delimiter, 20).map((r) => r.length), count = (w: number) => widths.filter((x) => x === w).length;
    const width = widths.reduce((a, b) => (b > 1 && (a < 2 || count(b) > count(a)) ? b : a), 1);
    if (width < 2) continue;
    const fit = count(width) / widths.length;
    if (fit > bestFit || (fit === bestFit && width > bestWidth)) { best = delimiter; bestFit = fit; bestWidth = width; }
  }
  return best;
}

/** Minimal RFC 4180 parse: quoted fields, doubled quotes, CRLF/LF. Returns rows of fields, at most `most` of them. */
export function parseCsv(text: string, delimiter = guessDelimiter(text), most = Infinity): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = "", inQuotes = false, i = 0;
  const pushField = () => { row.push(field); field = ""; };
  const pushRow = () => { pushField(); rows.push(row); row = []; };
  while (i < text.length && rows.length < most) {
    const c = text[i]!;
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field.trim() === "") { field = ""; inQuotes = true; i++; continue; } // later in a cell it is a mark of inches, or of a quote
    if (c === delimiter) { pushField(); i++; continue; }
    if (c === "\r") { if (text[i + 1] === "\n") { i++; continue; } pushRow(); i++; continue; } // lone CR = Mac-CSV row break
    if (c === "\n") { pushRow(); i++; continue; }
    field += c; i++;
  }
  if ((field !== "" || row.length > 0) && rows.length < most) pushRow();
  return rows.filter((r) => !(r.length === 1 && r[0]!.trim() === "")); // drop blank lines
}

export interface CsvImportContext {
  /** The exhibit's objects, for id/label resolution. AV objects are rejected per row (regions are image-only). */
  objects: { id: string; label: string; mediaType?: string }[];
  /** The exhibit's readings, for name/id resolution. */
  readings: { id: string; name: string }[];
  /** Where blank `object` cells land (the object open in the editor). */
  currentObjectId: string;
}

const REQUIRED = ["object", "comment"] as const; // x,y,w,h are OPTIONAL (sub-cycle B: coordinate-free → pending)

/** The three outcomes of reading a row's x,y,w,h cells (sub-cycle B):
 *  - `pending`: all four blank/absent → text held for "Place on image",
 *  - `region`: all four present & valid → a placed note's `[x,y,w,h]`,
 *  - `error`: some-but-not-all, non-numeric, or w/h ≤ 0 → a malformed (not omitted) region. */
export type RegionResult =
  | { kind: "pending" }
  | { kind: "region"; region: [number, number, number, number] }
  | { kind: "error"; reason: string };

/** Classify the four raw region cells. `Number("")` is 0, so a partial/blank cell must SKIP rather
 *  than silently place the note at the origin; w and h must be > 0. Pure + unit-tested. */
export function parseRegion(rawNums: readonly [string, string, string, string]): RegionResult {
  if (rawNums.every((v) => v === "")) return { kind: "pending" };
  const nums = rawNums.map(Number);
  if (rawNums.some((v) => v === "") || nums.some((n) => !Number.isFinite(n)) || nums[2]! <= 0 || nums[3]! <= 0) {
    return { kind: "error", reason: "x, y, w, h must all be numbers, and w and h must be greater than zero." };
  }
  return { kind: "region", region: nums as [number, number, number, number] };
}

// ---------------------------------------------------------------------------------------------
// Opt-in mapping (Archie-96e6): the dialect stays zero-config, the shared mapper is the override
// ---------------------------------------------------------------------------------------------
//
// Sheets authored to NO dialect exist (a reading log with a "Note" column, another tool's export).
// For those, the shared column-mapping step (ColumnMapper.svelte / column-mapper.ts — the same step
// MetadataImport presents) lets the author POINT each column at a dialect role, and planCsvImport
// reads the pointed columns by INDEX. Mapping is strictly opt-in: a role not named in the mapping
// still resolves by its dialect name, so a PARTIAL mapping only overrides what it points at, and a
// conforming header (csvHeaderConforms) never needs the mapper at all.

/** The fixed roles a column can be pointed at in the shared mapper. */
export type CsvRole = "object" | "comment" | "x" | "y" | "w" | "h" | "tags" | "reading";
export const CSV_ROLES: readonly CsvRole[] = ["object", "comment", "x", "y", "w", "h", "tags", "reading"];

/** Role → column index, as the shared mapper's grid resolves to (csvRoleMapping). */
export type CsvColumnMapping = Partial<Record<CsvRole, number>>;

/** The zero-config gate: does the header row already speak the dialect? Same normalization and the
 *  same required-column rule planCsvImport applies. True → the caller plans DIRECTLY and the shared
 *  mapper never opens; false → route the sheet through the mapper. */
export function csvHeaderConforms(header: readonly string[]): boolean {
  const names = header.map((h) => h.trim().toLowerCase());
  return REQUIRED.every((c) => names.includes(c));
}

/** A shared-mapper grid (per-column role value, "" = unmapped) → the role→index map
 *  planCsvImport accepts. The FIRST column mapped to a role wins; unrecognized values are ignored. */
export function csvRoleMapping(targets: readonly string[]): CsvColumnMapping {
  const mapping: CsvColumnMapping = {};
  targets.forEach((t, i) => {
    const role = t.trim().toLowerCase();
    if ((CSV_ROLES as readonly string[]).includes(role) && mapping[role as CsvRole] === undefined) {
      mapping[role as CsvRole] = i;
    }
  });
  return mapping;
}

/** The mapper's dropdown labels for the roles (the dialog's vocabulary for the fixed dialect). */
export const CSV_ROLE_LABELS: Record<CsvRole, string> = {
  object: "Item",
  comment: "Note text",
  x: "Region x",
  y: "Region y",
  w: "Region width",
  h: "Region height",
  tags: "Tags",
  reading: "Reading",
};

/** What people call these columns in their own sheets, besides Archie's name and the words in the menu. */
const EVERYDAY_NAMES: Partial<Record<CsvRole, readonly string[]>> = {
  object: ["media item", "image"],
  comment: ["note", "notes", "text", "annotation"],
  w: ["width"],
  h: ["height"],
  tags: ["tag", "keywords"],
};

/** The grid a mapping dialog OPENS with: each role takes the first column with Archie's own name for it, else the first
 *  with the words of the menu, else the first with an everyday name. A guess that the author corrects is better than an
 *  empty menu. This is a guess for the dialog only: a sheet goes past the dialog by Archie's own names (csvHeaderConforms). */
export function suggestRoleGrid(header: readonly string[]): string[] {
  const names = header.map((h) => h.trim().toLowerCase());
  const grid = header.map(() => "");
  for (const role of CSV_ROLES) {
    const at = [role, CSV_ROLE_LABELS[role].toLowerCase(), ...(EVERYDAY_NAMES[role] ?? [])].map((n) => names.indexOf(n)).find((n) => n >= 0);
    if (at !== undefined && grid[at] === "") grid[at] = role;
  }
  return grid;
}

/** The REQUIRED roles still unresolvable by this grid — the Import button's gate. A role is
 *  resolved when the grid points a column at it OR the header names it (a partial mapping only
 *  overrides what it points at — the same resolution planCsvImport applies). */
export function csvMappingMissing(header: readonly string[], grid: readonly string[]): CsvRole[] {
  const names = header.map((h) => h.trim().toLowerCase());
  const mapping = csvRoleMapping(grid);
  return REQUIRED.filter((c) => mapping[c] === undefined && !names.includes(c));
}

/** True when SOME but not all of x,y,w,h is resolvable (grid or name) — every region row would be a
 *  loud skip, so the dialog warns before that happens rather than after. Regions are all-or-nothing:
 *  point all four, or none (and draw boxes later with "Place on image"). */
export function csvRegionPartiallyPointed(header: readonly string[], grid: readonly string[]): boolean {
  const names = header.map((h) => h.trim().toLowerCase());
  const mapping = csvRoleMapping(grid);
  const pointed = (["x", "y", "w", "h"] as const).map((r) => mapping[r] !== undefined || names.includes(r));
  const count = pointed.filter(Boolean).length;
  return count > 0 && count < 4;
}

/** Plan an import from CSV text. Header row is required (column order is therefore free).
 *
 *  `mapping` (optional, Archie-96e6) points roles at column indexes — the shared mapper's output.
 *  It OVERRIDES name lookup for the roles it names; unnamed roles still resolve by dialect name, so
 *  a partial mapping only adds what the header can't say. With or without a mapping, object+comment
 *  must resolve somewhere, or the whole file refuses (no row could ever be read). */
export function planCsvImport(text: string, ctx: CsvImportContext, mapping?: CsvColumnMapping): CsvImportPlan {
  const rows = parseCsv(text);
  if (rows.length === 0) return { notes: [], pending: [], skipped: [{ row: 0, reason: "the file is empty" }] };

  const header = rows[0]!.map((h) => h.trim().toLowerCase());
  const col = (name: string) => {
    const pointed = mapping?.[name as CsvRole];
    return pointed !== undefined ? pointed : header.indexOf(name);
  };
  const missing = REQUIRED.filter((c) => col(c) === -1);
  if (missing.length > 0) {
    return {
      notes: [],
      pending: [],
      skipped: [
        {
          row: 0,
          reason: mapping
            ? `Missing columns: ${missing.join(", ")}. Point the columns that hold them in the column mapper.`
            : `Missing columns: ${missing.join(", ")}. The first row must be a header like: object,comment (x,y,w,h optional)`,
        },
      ],
    };
  }

  const byId = new Map(ctx.objects.map((o) => [o.id.toLowerCase(), o.id]));
  const byLabel = new Map(ctx.objects.map((o) => [o.label.trim().toLowerCase(), o.id]));
  const avIds = new Set(ctx.objects.filter((o) => o.mediaType).map((o) => o.id));
  const readingById = new Map(ctx.readings.map((r) => [r.id.toLowerCase(), r.id]));
  const readingByName = new Map(ctx.readings.map((r) => [r.name.trim().toLowerCase(), r.id]));

  const notes: CsvNotePlan[] = [];
  const pending: CsvPendingNote[] = [];
  const skipped: CsvImportPlan["skipped"] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r]!;
    const cell = (name: string) => (cells[col(name)] ?? "").trim(); // absent column → col()=-1 → "" (so x,y,w,h read blank)

    const objRaw = cell("object");
    const objectId = objRaw === "" ? ctx.currentObjectId : (byId.get(objRaw.toLowerCase()) ?? byLabel.get(objRaw.toLowerCase()));
    if (!objectId) { skipped.push({ row: r + 1, reason: `no item named "${objRaw}"` }); continue; }
    if (avIds.has(objectId)) { skipped.push({ row: r + 1, reason: "Audio and video can't take a region — skipped." }); continue; }

    const comment = cell("comment");
    if (comment === "") { skipped.push({ row: r + 1, reason: "empty comment" }); continue; }

    // Reading + tags apply to BOTH placed and pending notes (region-independent), so resolve them first.
    const readingRaw = cell("reading");
    let reading: string | undefined;
    if (readingRaw !== "") {
      reading = readingById.get(readingRaw.toLowerCase()) ?? readingByName.get(readingRaw.toLowerCase());
      if (!reading) { skipped.push({ row: r + 1, reason: `no reading named "${readingRaw}" — add it to this exhibit first` }); continue; }
    }
    const tags = cell("tags").split(/[|\s,\u060C\u3001\uFF0C]+/).map((t) => t.trim().replace(/^#/, "")).filter(Boolean);

    // Region is OPTIONAL. All four cells blank/absent → PENDING (placed later via "Place on image"). All four
    // present & valid → a placed note. Some-but-not-all (or non-numeric) → an ERROR: a malformed region
    // is not an omitted one, so skip it loudly rather than silently drop the x the author DID type.
    const region = parseRegion((["x", "y", "w", "h"] as const).map((n) => cell(n)) as [string, string, string, string]);
    if (region.kind === "pending") {
      pending.push({ objectId, comment, tags, ...(reading ? { reading } : {}) });
      continue;
    }
    if (region.kind === "error") {
      skipped.push({ row: r + 1, reason: region.reason });
      continue;
    }

    notes.push({ objectId, region: region.region, comment, tags, ...(reading ? { reading } : {}) });
  }
  return { notes, pending, skipped };
}
