// What a list does that the person must know before Import: the rows that it leaves out, and the words of a person that it
// replaces. As sentences for the line beside the button, and as a table to repair the list with. Prior art: Omeka's CSV
// Import and Wikidata's QuickStatements both report by row; OpenRefine shows old beside new before anything is written.
import type { Table } from "./table-source.js";
import { csvOf, type LeftOut, type PlannedUpdate, type Why } from "./metadata-import.js";

const REASONS: readonly [Why, one: string, many: string][] = [
  ["none", "names no item", "name no item"],
  ["unproven", "may be about a picture whose exact file name Archie did not keep", "may be about pictures whose exact file names Archie did not keep"],
  ["unclear", "can mean more than one item", "can mean more than one item"],
  ["repeated", "is in the list more than once", "are in the list more than once"],
  ["place", "has no folder", "have no folder"],
  ["license", "has a licence that Archie can't publish", "have a licence that Archie can't publish"],
  ["other", "is about another exhibit or folder", "are about other exhibits or folders"],
  ["same", "says the same as another row", "say the same as another row"],
];
const rowsOf = (n: number) => (n === 1 ? "1 row" : `${n} rows`);

/** “Left out 5 rows: 3 name no item, 2 have no folder.” `about`: what the rows about others are about. */
export function leftOutLine(skipped: readonly LeftOut[], about = ""): string {
  if (skipped.length === 0) return "";
  const reasons = REASONS.flatMap(([why, one, many]) => {
    const n = skipped.filter((s) => s.why === why).length;
    return n === 0 ? [] : [{ n, says: `${n === 1 ? one : many}${why === "other" && about ? `: ${about}` : ""}` }];
  });
  if (reasons.length === 1) return `Left out ${rowsOf(skipped.length)}: ${skipped.length === 1 ? "it" : "they"} ${reasons[0]!.says}.`;
  return `Left out ${rowsOf(skipped.length)}: ${reasons.map((r) => `${r.n} ${r.says}`).join("; ")}.`;
}

/** Their rows as they are in the list, each with its line and the reason, so that a person can repair them. */
export function leftOutCsv({ rows, above }: Table, skipped: readonly LeftOut[]): string {
  return csvOf([["Line in your list", "Why Archie left it out", ...rows[0]!], ...skipped.map((s) => [String(s.row), s.reason, ...rows[s.row - 1 - above]!])]);
}

/** “Replaces the title of 3 items and the date of 1 item.” */
export function replacesLine(updates: readonly PlannedUpdate[]): string {
  const fields = new Map<string, number>();
  for (const { changes } of updates) for (const c of changes) if (c.replaces) fields.set(c.field, (fields.get(c.field) ?? 0) + 1);
  const each = [...fields].map(([field, n]) => `the ${field.toLowerCase()} of ${n === 1 ? "1 item" : `${n} items`}`);
  return each.length === 0 ? "" : `Replaces ${each.length > 1 ? `${each.slice(0, -1).join(", ")} and ${each.at(-1)}` : each[0]}.`;
}
