// Who wrote what in a library file: for the message after it was opened, and for "2 new notes" (import-freshness.ts).
import { AnnotationSession, asClientId, type AnnotationLog, type ClientId } from "@render/core";
import { editorLabel, isName } from "./collab-attribution.js";

export interface CollabBreakdown {
  /** Live note counts by everyone who isn't `you`, descending. */
  others: { editor: string; count: number }[];
  /** Live notes attributed to `you`. */
  yours: number;
}

/** Count LIVE notes (heads projection — edits don't double-count, deletions drop out) per editor
 *  across all exhibits' logs. */
export function collabBreakdown(logs: Record<string, AnnotationLog>, you: ClientId): CollabBreakdown {
  const counts = new Map<string, number>();
  for (const log of Object.values(logs)) {
    for (const note of new AnnotationSession(you, log).notes()) {
      const editor = String(note.lastEditor ?? "unknown");
      counts.set(editor, (counts.get(editor) ?? 0) + 1);
    }
  }
  const yours = counts.get(String(you)) ?? 0;
  counts.delete(String(you));
  const others = [...counts.entries()]
    .map(([editor, count]) => ({ editor, count }))
    .sort((a, b) => b.count - a.count);
  return { others, yours };
}

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
const joined = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`);
const NAMED = 3, NOBODY = asClientId("anonymous");

/** What a library file that was just opened has in it. By whom, only for notes with a name on them: whose the others are,
 *  nobody can tell. */
export function openedText(file: string, exhibits: readonly { objects: readonly unknown[] }[], logs: Record<string, AnnotationLog>): string {
  const { others, yours: unnamed } = collabBreakdown(logs, NOBODY);
  const total = others.reduce((n, o) => n + o.count, unnamed), named = others.filter((o) => isName(o.editor)), rest = named.slice(NAMED);
  const by = [...named.slice(0, NAMED).map((o, i) => `${total === named[0]!.count ? "" : i === 0 ? `${o.count.toLocaleString()} of them ` : `${o.count.toLocaleString()} `}by ${editorLabel(o.editor, NOBODY)}`),
    ...(rest.length > 0 ? [`${rest.reduce((n, o) => n + o.count, 0).toLocaleString()} by ${rest.length === 1 ? "another person" : `${rest.length} other people`}`] : [])];
  const items = exhibits.reduce((n, e) => n + e.objects.length, 0);
  const notes = total === 0 ? "no notes" : `${count(total, "note")}${by.length === 0 ? "" : total === named[0]!.count ? ` ${by[0]}` : `, ${joined(by)}`}`;
  return `Opened “${file}”. It has ${count(items, "item")} and ${notes}.`;
}
