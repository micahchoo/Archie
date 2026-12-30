// One list for all exhibits (metadata-import.ts has the rules for one exhibit, the fields and the patches). A camera calls
// a picture of every folder IMG_0001, so a file name alone seldom says which item a row means: here an item is known by its
// exhibit, its folder in the exhibit and its file name, as a path whose first folder is the exhibit.
//
// It is one plan over all items, and not the plan of one exhibit made many times: a row could then change items in two.
// Prior art: OpenRefine joins on a key made of several columns. Tropy (commands/item/tags.js) changes many items in one act.
import { itemKey } from "./library-items.js";
import { addressesOf } from "./slug.js";
import {
  METADATA_TEMPLATE_COLUMNS, applyRows, buildMatchIndex, changingRows, csvOf, folderKey, folderOf, foldersFirst, doubtOf, matchOf, namesElsewhere, readList, templateRow, twice,
  type ColumnMapping, type ImportObject, type ListRow, type MatchIndex, type MetadataImportPlan, type Named, type OwnRows,
} from "./metadata-import.js";

export interface ImportExhibit { title: string; slug: string; objects: readonly ImportObject[] }

export interface LibraryImportPlan extends MetadataImportPlan {
  /** How many exhibits have an item that changes. */
  changed: number;
  /** The exhibits with items that no row is about, by title. */
  lacking: string[];
  /** What the column of folders says and no exhibit has. */
  strange: string[];
}

interface Known { all: MatchIndex; folders: ReadonlyMap<string, MatchIndex> }
/** What a path can stand for: a folder in an exhibit, or without `folder` the exhibit itself. `exact`: the path says that
 *  and nothing else. `deeper`: a folder in an exhibit that knows no folders. */
interface Fit { exhibit: Known; folder?: string; exact: boolean; deeper?: true }

export function planLibraryImport(source: string | readonly (readonly string[])[], mapping: ColumnMapping, { exhibits, above }: { exhibits: readonly ImportExhibit[]; above?: number | undefined }): LibraryImportPlan {
  const items = new Map<string, ImportObject>(), keys = new Map<ImportObject, string>(), of = new Map<string, ImportExhibit>();
  for (const e of exhibits) for (const o of e.objects) {
    const key = itemKey(e.slug, o.id);
    items.set(key, o); keys.set(o, key); of.set(key, e);
  }
  const every = [...items.values()];
  const indexOf = (objects: readonly ImportObject[]) => buildMatchIndex(objects, mapping.matchKey, (o) => keys.get(o)!);
  let index = indexOf(every), read = readList(source, mapping, index, above);
  if ("refusal" in read) return { updates: [], unchanged: 0, skipped: [], refusal: read.refusal, changed: 0, lacking: [], strange: [] };
  // "Path" is also what people call the place of a file on their disk. Archie has no such path, but its end is a folder and a name.
  if (mapping.matchKey === "path" && read.rows.every((row) => row.match.kind === "none")) {
    mapping = { ...mapping, matchKey: "filename" };
    index = indexOf(every);
    read = readList(source, mapping, index, above) as Exclude<typeof read, { refusal: string }>;
  }
  const { header, rows } = read;

  const own: Placed = rowsByPlace(rows, header, mapping, exhibits, indexOf) ?? { rows, skipped: [], strange: [] };
  const plan = applyRows(own, items, mapping, (row) => {
    const name = (row.cells[mapping.matchColumn] ?? "").trim();
    if (row.match.kind === "none") return own.placeOf && `“${own.placeOf(row)}” has no “${name.split(/[\\/]/).at(-1)}”`;
    if (row.match.kind !== "ambiguous") return undefined;
    const { ids } = row.match, places = new Set(ids.map((key) => of.get(key)!));
    return places.size === 1 ? undefined : `“${name}” can be ${ids.length} items, in ${listed([...places].map((e) => e.title))}`;
  });
  const updates = plan.updates.map((u) => ({ ...u, slug: of.get(u.objectId)!.slug, objectId: items.get(u.objectId)!.id }));
  const unproven = plan.unproven?.map((u) => ({ ...u, slug: of.get(u.objectId)!.slug, objectId: items.get(u.objectId)!.id }));
  const elsewhere = own.chosen || mapping.matchKey !== "filename" ? [] : namesElsewhere(rows, changingRows(rows, updates), header, mapping.matchColumn, []);
  const spoken = new Set(own.rows.flatMap((row) => (row.match.kind === "one" ? [of.get(row.match.objectId)!] : [])));
  return {
    ...plan, updates, ...(unproven ? { unproven } : {}),
    changed: new Set(updates.map((u) => u.slug)).size,
    lacking: exhibits.filter((e) => e.objects.length > 0 && !spoken.has(e)).map((e) => e.title),
    strange: own.strange,
    ...(elsewhere.length > 0 ? { elsewhere: { names: elsewhere } } : {}),
    ...(own.chosen ? { chosen: own.chosen } : {}),
  };
}

/** “A”, “B” and “C”; with more than three, the first two and how many more. */
export function listed(names: readonly string[]): string {
  const all = [...new Set(names)].map((n) => `“${n}”`);
  return all.length > 3 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} more` : all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all[0] ?? "";
}

type Placed = OwnRows & { strange: string[]; placeOf?: (row: ListRow) => string };

/** The rows, each with the item that its folder and its name say together: by the column that says it for the most rows.
 *  Null when no column names an exhibit or a folder of one. An id and a whole address name one item, and need none. */
function rowsByPlace(all: readonly ListRow[], header: readonly string[], mapping: ColumnMapping, exhibits: readonly ImportExhibit[], indexOf: (objects: readonly ImportObject[]) => MatchIndex): Placed | null {
  if (mapping.matchKey !== "filename" && mapping.matchKey !== "identifier") return null;
  const repeats = twice(all) || all.some((row) => row.match.kind === "ambiguous");
  if (mapping.matchKey === "identifier" && !repeats) return null;
  const fits = placesOf(exhibits, indexOf);

  let best: { n: number; placed: Placed } | undefined;
  for (const { i, name, folder } of foldersFirst(header, mapping.matchColumn)) {
    if (!folder && (!repeats || best)) break;
    const inName = i === mapping.matchColumn;
    const fileOf = (row: ListRow) => {
      const cell = (row.cells[mapping.matchColumn] ?? "").trim();
      return mapping.matchKey === "filename" ? cell.split(/[\\/]/).at(-1)! : cell;
    };
    const placeOf = (row: ListRow) => {
      const cell = (row.cells[i] ?? "").trim(), path = cell.split(/[\\/]/);
      const withFile = inName || (path.length > 1 && path.at(-1)!.trim().toLowerCase() === fileOf(row).toLowerCase());
      return withFile ? path.slice(0, -1).join("/") : cell;
    };
    const place = withoutRivals(new Set(all.map(placeOf)), fits);

    const rows: ListRow[] = [], skipped: OwnRows["skipped"] = [], strange = new Set<string>();
    let first: ListRow | undefined, others = 0, n = 0;
    for (const row of all) {
      const said = placeOf(row), at = place(said);
      if (said === "") {
        const cell = (row.cells[i] ?? "").trim();
        skipped.push({ row: row.line, why: "place", reason: inName && cell !== "" ? `“${cell}” has no folder before it` : `“${name}” is empty` });
      } else if (at === null) {
        skipped.push({ row: row.line, why: "unclear", reason: `“${said}” can be more than one folder` });
      } else if (at.length === 0) {
        others++;
        strange.add(said);
        skipped.push({ row: row.line, why: "other", reason: `no exhibit or folder here is called “${said}”` });
      } else {
        const match = matchOf(bestOf(at.map((fit) => itemsAt(fit, fileOf(row)))));
        if (match.kind === "one") { n++; first ??= row; }
        rows.push({ ...row, match });
      }
    }
    if (rows.length === 0 || (!folder && (n === 0 || twice(rows))) || n <= (best?.n ?? -1)) continue;
    best = { n, placed: { rows, skipped, strange: [...strange], placeOf, chosen: { rows: rows.length, others, column: name, first: (first ?? rows[0]!).cells } } };
  }
  return best?.placed ?? null;
}

/** All that they name, without a guess when one of them is sure. */
function bestOf(named: readonly Named[]): Named {
  const found = named.filter((n) => n.ids.length > 0), least = Math.min(...found.map(doubtOf)), best = found.filter((n) => doubtOf(n) === least);
  return { ids: [...new Set(best.flatMap((n) => n.ids))], ...(least === 1 ? { unsure: true } : least === 2 ? { unproven: true } : {}) };
}

/** An exhibit that is named without a folder: first its items that have none, then all. */
function itemsAt({ exhibit, folder }: Fit, file: string): Named {
  if (folder !== undefined) return exhibit.folders.get(folder)!.find(file);
  const loose = exhibit.folders.get("")?.find(file), all = exhibit.all.find(file);
  return loose && loose.ids.length > 0 && doubtOf(loose) <= doubtOf(all) ? loose : all;
}

const push = <T>(m: Map<string, T[]>, key: string, value: T) => { const at = m.get(key); if (at) at.push(value); else m.set(key, [value]); };

/** All that a path of the list can stand for. */
function placesOf(exhibits: readonly ImportExhibit[], indexOf: (objects: readonly ImportObject[]) => MatchIndex): (path: string) => Fit[] {
  const byTitle = new Map<string, Known[]>(), bySlug = new Map<string, Known[]>();
  const ends = new Map<string, { exhibit: Known; folder: string }[]>(); // "1961/front" is there as "1961/front" and as "front"
  for (const e of exhibits) {
    const objects = new Map<string, ImportObject[]>();
    for (const o of e.objects) push(objects, folderOf(o), o);
    const known: Known = { all: indexOf(e.objects), folders: new Map([...objects].map(([f, some]) => [f, indexOf(some)])) };
    push(byTitle, folderKey(e.title), known);
    push(bySlug, e.slug, known);
    for (const folder of known.folders.keys()) if (folder !== "") {
      const parts = folder.split("/");
      parts.forEach((_, at) => push(ends, parts.slice(at).join("/"), { exhibit: known, folder }));
    }
  }
  const named = (text: string) => [...new Set([...(byTitle.get(folderKey(text)) ?? []), ...addressesOf(text).flatMap((slug) => bySlug.get(slug) ?? [])])];
  /** The folders that have this path, or the same end. */
  const foldersAt = (parts: readonly string[]): (Fit & { folder: string })[] => {
    const path = parts.join("/"), whole = (ends.get(path) ?? []).map((p) => ({ ...p, exact: p.folder === path }));
    if (whole.some((p) => p.exact)) return whole.filter((p) => p.exact);
    return [...whole, ...parts.slice(1).flatMap((_, at) => { const end = parts.slice(at + 1).join("/"); return (ends.get(end) ?? []).filter((p) => p.folder === end).map((p) => ({ ...p, exact: false })); })];
  };
  return (path) => {
    const raw = path.split(/[\\/]/).filter((part) => folderKey(part) !== ""), parts = raw.map(folderKey);
    const itself: Fit[] = named(path).map((exhibit) => ({ exhibit, exact: true })), inside: Fit[] = [], deeper: Fit[] = [];
    let any = itself.length > 0;
    raw.forEach((part, at) => {
      const rest = parts.slice(at + 1);
      for (const exhibit of named(part)) {
        any = true;
        if (rest.length === 0) { if (!itself.some((f) => f.exhibit === exhibit)) itself.push({ exhibit, exact: at === 0 }); continue; }
        inside.push(...foldersAt(rest).filter((p) => p.exhibit === exhibit).map((p) => ({ ...p, exact: p.exact && at === 0 })));
        if (exhibit.folders.size === 1 && exhibit.folders.has("")) deeper.push({ exhibit, exact: false, deeper: true });
      }
    });
    if (inside.length > 0) return inside; // the exhibit and the folder together say more than each alone
    if (itself.length > 0) return [...itself, ...foldersAt(parts).filter((p) => p.exact)];
    return any ? deeper : foldersAt(parts);
  };
}

/**
 * What each path stands for, when all paths of the list are known: "1950/Fair" and "1970/Fair" cannot both be "Fair". The
 * one that says it exactly has it, and without one nobody knows: null. As placeFolders does for one exhibit.
 */
function withoutRivals(paths: ReadonlySet<string>, fits: (path: string) => Fit[]): (path: string) => Fit[] | null {
  const all = new Map([...paths].map((path) => [path, path === "" ? [] : fits(path)]));
  const claims = new Map<Known, Map<string, { exact: boolean; ends: Set<string> }>>();
  const claimOf = ({ exhibit, folder = "" }: Fit) => {
    const folders = claims.get(exhibit) ?? new Map<string, { exact: boolean; ends: Set<string> }>(), claim = folders.get(folder) ?? { exact: false, ends: new Set<string>() };
    claims.set(exhibit, folders.set(folder, claim));
    return claim;
  };
  for (const [path, some] of all) for (const fit of some) {
    if (fit.exact) claimOf(fit).exact = true; else if (!fit.deeper) claimOf(fit).ends.add(folderKey(path));
  }
  return (path) => {
    const some = all.get(path)!, ends = some.filter((f) => !f.exact && !f.deeper);
    if (ends.length === 0) return some;
    const claim = claimOf(ends[0]!);
    return ends.length > 1 ? null : claim.exact ? some.filter((f) => f !== ends[0]) : claim.ends.size > 1 ? null : some;
  };
}

/** The starter spreadsheet of one exhibit, for all of them: with the exhibit beside each id, for the person who fills it in. */
export function buildLibraryTemplate(exhibits: readonly ImportExhibit[]): string {
  const [id, ...rest] = METADATA_TEMPLATE_COLUMNS;
  return csvOf([[id, "exhibit", ...rest], ...exhibits.flatMap((e) => e.objects.map((o) => { const [own, ...more] = templateRow(o); return [own!, e.title, ...more]; }))]);
}
