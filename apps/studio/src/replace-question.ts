// What to tell a person before another library takes the place of the one in this browser: what goes, and
// what of it the other library does not have. Pure, for ReplaceLibraryDialog.
import { AnnotationSession, commentTextOf, stripMarkdown, type AnnotationLog, type AnnotationRecord, type ClientId } from "@render/core";
import { dedupeHeadsByLogicalId } from "./note-heads.js";
import { whenOf } from "./when-of.js";

export interface ReplaceQuestion {
  /** The library that goes, in quotes, or "this library" when it has no name. */
  library: string;
  /** The file or folder that is being opened. */
  opening: string;
  /** "60 exhibits, 195 items and 12 notes", or "its title and details" */
  holds: string;
  /** What only this library has. Null when that is nothing, or when the two are different works: then it is all. */
  onlyHere: string | null;
  /** When each was last changed. Null: it does not say, as a website. */
  changed: { here: string | null; there: string | null };
  /** Was this one changed after the one that is being opened? */
  isOlder: boolean;
}

interface LibraryHere {
  title: string | undefined;
  /** The author's own exhibits, with their notes. */
  exhibits: { slug: string; title: string; changedAt?: string; objects: readonly { id: string }[]; log: AnnotationLog }[];
}
interface LibraryThere { library: { exhibits: readonly { slug: string; changedAt?: string; objects: readonly { id: string }[] }[] }; logs: Record<string, AnnotationLog> }

/** The last change that a library knows of, in ms, or null. */
function lastChange(exhibits: readonly { changedAt?: string }[], logs: readonly AnnotationLog[]): number | null {
  let last = -Infinity;
  for (const at of [...exhibits.map((e) => e.changedAt), ...logs.flatMap((log) => log.map((v) => v.modifiedAt))]) {
    const ms = Date.parse(at ?? "");
    if (ms > last) last = ms;
  }
  return Number.isFinite(last) ? last : null;
}
const NAMED = 3;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const quoted = (texts: string[]) =>
  texts.slice(0, NAMED).map((t) => `“${t}”`).join(", ") + (texts.length > NAMED ? ` and ${texts.length - NAMED} more` : "");
const joined = (parts: string[]) => parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
function beginningOf(note: AnnotationRecord): string {
  const text = stripMarkdown(commentTextOf(note) ?? "").replace(/\s+/g, " ").trim();
  return text.length > 60 ? `${text.slice(0, 59).trimEnd()}…` : text || "a note without text";
}

export function replaceQuestion(here: LibraryHere, there: LibraryThere, opening: string, you: ClientId): ReplaceQuestion {
  const notesOf = (log: AnnotationLog) => dedupeHeadsByLogicalId(new AnnotationSession(you, log).notes());
  const notes = here.exhibits.flatMap((e) => notesOf(e.log));
  const items = here.exhibits.reduce((n, e) => n + e.objects.length, 0);
  // By version, so a note with newer text here counts as well.
  const version = (r: AnnotationRecord) => `${r.logicalId} ${r.rev}`;
  const known = new Set(Object.values(there.logs).flatMap((log) => log.map(version)));
  // By its address or by an item: an exhibit can have got another address since (ADR-0031), and a file does not keep its id.
  const slugs = new Set(there.library.exhibits.map((e) => e.slug)), theirItems = new Set(there.library.exhibits.flatMap((e) => e.objects.map((o) => o.id)));
  const isThere = (e: LibraryHere["exhibits"][number]) => slugs.has(e.slug) || e.objects.some((o) => theirItems.has(o.id));
  const sameWork = here.exhibits.some(isThere);
  const newNotes = notes.filter((n) => !known.has(version(n)));
  const newExhibits = here.exhibits.filter((e) => !isThere(e));
  const changedHere = lastChange(here.exhibits, here.exhibits.map((e) => e.log)), changedThere = lastChange(there.library.exhibits, Object.values(there.logs));
  const when = (ms: number | null) => (ms === null ? null : whenOf(new Date(ms).toISOString()));
  return {
    changed: { here: when(changedHere), there: when(changedThere) },
    isOlder: changedHere !== null && changedThere !== null && changedHere > changedThere,
    library: here.title?.trim() ? `“${here.title.trim()}”` : "this library",
    opening,
    holds: here.exhibits.length === 0 ? "its title and details" : joined([
      count(here.exhibits.length, "exhibit"),
      ...(items > 0 ? [count(items, "item")] : []),
      ...(notes.length > 0 ? [count(notes.length, "note")] : []),
    ]),
    onlyHere: !sameWork ? null : joined([
      ...(newNotes.length > 0 ? [`${count(newNotes.length, "note")} (${quoted(newNotes.map(beginningOf))})`] : []),
      ...(newExhibits.length > 0 ? [`${count(newExhibits.length, "exhibit")} (${quoted(newExhibits.map((e) => e.title))})`] : []),
    ]) || null,
  };
}
