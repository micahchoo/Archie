// App-local attribution helpers (Archie-90f1). Attribution is APP-LOCAL chrome — it reads ONLY the
// `lastEditor` stamp already on each AnnotationRecord (populated + serialized per the identity audit)
// and the local display name; it never adds a model/schema field (carry-sentinel territory stays
// untouched). Pure + DOM-free so the ≥2-editor gate, the editor label, and the relative-time chip are
// unit-tested here rather than smoke-tested in the Svelte shell.
import { sameWriting, writerVersion, type AnnotationRecord, type ClientId } from "@render/core";

/** The distinct editors (lastEditor stamp) across a note set. Undefined/empty stamps fold to "unknown"
 *  — a note with no recorded editor is still ONE bucket, so it can't inflate the count past a real
 *  second author. */
export function distinctEditors(notes: readonly Pick<AnnotationRecord, "lastEditor">[]): Set<string> {
  const s = new Set<string>();
  for (const r of notes) s.add(String(r.lastEditor ?? "unknown"));
  return s;
}

export const NO_NAME = "No name";
/** Did a person give this name? */
export const isName = (editor: string): boolean => editor !== "unknown" && editor !== "anonymous" && editor.trim() !== "";

/** Human label for an editor stamp. The stamp IS the chosen display name (author = asClientId(name), so
 *  a note authored by "Meera" carries lastEditor "Meera") — show it verbatim. Your own edits read "You",
 *  but only when you gave a name: without one, everybody who gave none has the same stamp. Such a stamp reads "No name",
 *  for it can be yours from before you gave one; an opaque machine id (long, no spaces) falls back
 *  to a short prefix so a raw ClientId never leaks a wall of characters into a chip. */
export function editorLabel(editor: string | undefined, you: ClientId): string {
  const e = String(editor ?? "unknown");
  if (!isName(e)) return NO_NAME;
  if (e === String(you)) return "You";
  if (e.length > 16 && !/\s/.test(e)) return `${e.slice(0, 6)}…`;
  return e;
}

/** Coarse relative time from an ISO timestamp ("just now" / "2m ago" / "3h ago" / "2d ago" / "5w ago").
 *  Empty string for an absent/unparseable stamp so a chip degrades to just the name. */
export function relativeTime(iso: string | undefined, now: number = Date.now()): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 45) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d ago`;
  const w = Math.floor(d / 7);
  return `${w}w ago`;
}

/** Who wrote the note first, also when that person gave no name. Undefined when its first version is not here, as in a library that came from a website. */
export const writerOf = (versions: readonly AnnotationRecord[]) => writerVersion(versions)?.lastEditor;

/** All who wrote these notes: first, or the words that they have now. With one person, or none, no name is shown (Archie-d71c). */
export function peopleIn(notes: readonly AnnotationRecord[], versionsOf: (note: AnnotationRecord) => readonly AnnotationRecord[]): Set<string> {
  return new Set([...distinctEditors(notes), ...notes.flatMap((note) => { const by = writerOf(versionsOf(note)); return by !== undefined ? [String(by)] : []; })]);
}

/** When the words or the mark of this version were written: a tag or a reading that came later has a version too. */
function writtenAt(note: AnnotationRecord, versions: readonly AnnotationRecord[]): string {
  let at = note;
  for (;;) {
    const before = versions.find((v) => (v.rev === at.parent || at.mergeParents?.includes(v.rev)) && !v.deleted && v.lastEditor === at.lastEditor && sameWriting(v, at));
    if (!before) return at.modifiedAt;
    at = before;
  }
}

/** "Meera · 2d ago", or "Note by Meera · Last edited by You · 2d ago", or "Note without a name · Last edited by You". Without the time when that is not known. */
export function byline(note: AnnotationRecord, versions: readonly AnnotationRecord[], you: ClientId, now?: number): string {
  const by = writerOf(versions), last = editorLabel(note.lastEditor, you), when = relativeTime(writtenAt(note, versions), now);
  const who = by === undefined || by === note.lastEditor || !(isName(by) || isName(note.lastEditor)) ? last : `${isName(by) ? `Note by ${editorLabel(by, you)}` : "Note without a name"} · Last edited by ${last}`;
  return when ? `${who} · ${when}` : who;
}
