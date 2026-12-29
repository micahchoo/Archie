// Gives the words that typing-draft.svelte.ts kept back to the note, section, reading or item that they were typed in.
// Only over a text that they were typed over: when it is another one now, that one is newer and stays, and the person
// is told and gets the words to copy. Apart from the rest, because hardly any start needs it.
import { AnnotationSession, asClientId, asExhibitId, commentTextOf, localSectionId, readStructureReport, tagsOf, type AnnotationRecord, type LogicalId, type W3CBody } from "@render/core";
import { hasParkedNotes, parkedNotes, parkNotes } from "./parked-notes.js";
import { readJson, safeGet } from "./persisted.js";
import { openExhibitAnnotationsDir, openExhibitStructureDirIfExists, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { headsOfId } from "./section-versions.js";
import type { Draft } from "./typing-draft.svelte.js";
import { LEFT_KEY, noteLeft } from "./typing-keep.js";

type Row = { id: string } & Record<string, unknown>;
const tagList = (text: string): string[] => text.split(",").map((t) => t.trim()).filter(Boolean);
/** As a field gives it back: without the carriage returns of Windows. */
const lines = (text: string): string => text.replace(/\r\n?/g, "\n");
/** The store has all of the words. */
const holds = (stored: string, d: Draft, part: string): boolean =>
  part === "tags" ? tagList(d.text).every((t) => tagList(stored).includes(t)) : stored.includes(d.text.trim());
/** Two times of one act: typing-keep.ts counts on by 1 ms where the clock stands still. */
const SAME_ACT_MS = 100;
const isOver = (stored: string, d: Draft): boolean => d.over.some((o) => o.trim() === stored.trim());

/** True: the words are in their place, or were there already. */
async function toNote(d: Draft, id: LogicalId, part: string): Promise<boolean> {
  const dir = await openExhibitAnnotationsDir(d.slug);
  if (!dir) return false;
  const session = await AnnotationSession.load(dir, () => asClientId(safeGet("archie.displayName.v1") || "anonymous"));
  if (session.loadCorruption.length > 0) return false; // a write over a damaged history would make it worse
  session.importChanges(parkedNotes(d.slug));
  const text = (r: AnnotationRecord) => (part === "tags" ? tagsOf(r).join(", ") : lines(commentTextOf(r) ?? ""));
  const heads = session.conflictHeads(id), head = heads[0];
  if (!head) return false;
  // The author deleted it with these words in it.
  if (heads.every((h) => h.deleted)) return session.entries.some((r) => r.logicalId === id && holds(text(r), d, part));
  // They were stored after they were typed, and an Undo or a later edit took them away. The same words can also be typed
  // again after an Undo: then they are newer than every version that has them.
  const words = part === "tags" ? tagList(d.text).join(", ") : d.text.trim();
  if (heads.length === 1 && session.versionsOf(id).some((v) => text(v).trim() === words && Date.parse(v.modifiedAt) >= d.at! - SAME_ACT_MS)) return true;
  if (heads.length > 1 || !isOver(text(head), d)) return heads.some((h) => holds(text(h), d, part));
  if (text(head).trim() === words) return true; // typed, and taken back
  const known = new Set(session.entries.map((r) => r.rev));
  const body: W3CBody[] = [
    { type: "TextualBody", value: part === "tags" ? commentTextOf(head) ?? "" : d.text, purpose: "commenting" },
    ...(part === "tags" ? tagList(d.text) : tagsOf(head)).map((value) => ({ type: "TextualBody" as const, value, purpose: "tagging" as const })),
  ];
  session.editNote(id, { body });
  const made = session.entries.filter((r) => !known.has(r.rev));
  parkNotes(d.slug, made);
  return made.every((r) => parkedNotes(d.slug).some((p) => p.rev === r.rev)); // this browser may refuse to park
}

/** A section's words go to its history first and to `library.json` after that. So a page that died just after the field was left
 *  has all of them in the history, and here only what was typed up to the last look. Then the history's words count. */
async function asLeft(ex: ExhibitMeta, d: Draft, [kind, id, part]: string[]): Promise<Draft> {
  const dir = kind === "section" && ex.id ? await openExhibitStructureDirIfExists(d.slug) : null;
  if (!dir) return d;
  const { log, corrupt } = await readStructureReport(dir, "working", asExhibitId(ex.id));
  const all = log.filter((v) => localSectionId(v.logicalId) === id);
  const text = (v: (typeof all)[number]) => lines((part === "title" ? v.title : v.prose) ?? "");
  // One that still has the text from before the words is another edit, for example of the order.
  const wasLeft = all.some((v) => !isOver(text(v), d) && Date.parse(v.modifiedAt) >= d.at! - SAME_ACT_MS);
  const heads = headsOfId(log, id!);
  return wasLeft && corrupt.length === 0 && heads.length === 1 ? { ...d, text: text(heads[0]!) } : d; // two wait for Review
}

/** The exhibit with the words in it, or the same one when it had them. Null: they have no place. */
function toExhibit(ex: ExhibitMeta, d: Draft, [kind, id, part, objectId]: string[]): ExhibitMeta | null {
  const list = ({ section: "sections", reading: "readings", item: "objects" } as const)[kind as "section"];
  if (!list || !id || !part) return null;
  const rows = (ex[list] ?? []) as unknown as Row[];
  const row = rows.find((r) => r.id === id);
  const text = part === "title" ? d.text.replace(/\s*\n\s*/g, " ") : part === "prose" && kind === "section" ? d.text : d.text.trim(); // as the field gives it
  if (!row) {
    // The first section is stored with the first words in it.
    if (kind !== "section" || rows.length > 0 || !d.over.includes("") || !ex.objects.some((o) => o.id === objectId)) return null;
    return { ...ex, sections: [{ id, title: "", objectId: objectId!, ...{ [part]: text } }] };
  }
  const stored = lines(String(row[part] ?? ""));
  if (!isOver(stored, d)) return holds(stored, { ...d, text }, part) ? ex : null;
  if (text === stored || (!text && (part === "name" || part === "label"))) return ex; // a name is never empty
  const { [part]: _old, ...rest } = row;
  const next = text || kind === "section" ? { ...row, [part]: text } : rest;
  const edited: object = { [list]: rows.map((r) => (r === row ? next : r)) };
  return { ...ex, ...edited, changedAt: new Date().toISOString() };
}

export async function giveBack(drafts: readonly Draft[], library: LibraryMeta): Promise<{ meta: LibraryMeta; drafts: Draft[]; lost: Draft[]; settled(): void }> {
  let meta = library;
  const back: Draft[] = [], lost: Draft[] = [];
  const left = readJson(LEFT_KEY, (v): v is Draft[] => Array.isArray(v)) ?? [];
  for (const kept of drafts) {
    if (typeof kept?.text !== "string") continue; // no words
    // The page can have closed before the file had the last text of the field. The same page wrote both.
    // With no time in one of them, the file counts: the worst is then a message that was not needed.
    const last = kept.lost ? undefined : left.find((l) => l.slug === kept.slug && l.item === kept.item && l.field === kept.field && l.at! >= kept.at!);
    const d = last ? { ...kept, text: last.text, at: last.at! } : kept;
    const ex = meta.exhibits.find((e) => e.slug === d.slug && e.objects.some((o) => o.id === d.item));
    const field = String(d.field).split(" ");
    let done = false;
    try {
      if (d.lost) done = false;
      else if (ex && field[0] === "note") done = await toNote(d, field[1] as LogicalId, field[2]!);
      else if (ex) {
        const next = toExhibit(ex, await asLeft(ex, d, field), field);
        done = next !== null;
        if (next && next !== ex) meta = { ...meta, exhibits: meta.exhibits.map((e) => (e === ex ? next : e)) };
      }
    } catch (e) { console.error("[typing] these words could not go back", e); }
    if (done) back.push(d);
    else if (d.text.trim()) lost.push({ ...d, lost: true });
  }
  return { meta, drafts: back, lost, settled: noteLeft };
}
