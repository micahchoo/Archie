// What an author does to several notes at once: the same acts as on one note. Each is one stored change with one Undo,
// which takes back only what the act wrote and nobody changed since.
import { tagsOf, type AnnotationRecord, type LogicalId, type Reading, type W3CBody } from "@render/core";
import type { Act } from "./undo-line.svelte.js";
import type { UndoWire } from "./undo-wire.js";

export interface NoteActsDeps {
  wire: Pick<UndoWire, "notes" | "changeNotes" | "removeNotes">;
  offerUndo: (act: Act) => void;
  /** Bring a note that came back into view. */
  show: (id: string) => void;
}

const many = (n: number) => (n === 1 ? "1 note" : `${n} notes`);
const bodies = (r: AnnotationRecord): W3CBody[] => (r.body === undefined ? [] : Array.isArray(r.body) ? r.body : [r.body]);
const isTag = (b: W3CBody, tag: string) => "purpose" in b && b.purpose === "tagging" && "value" in b && b.value === tag;

export function createNoteActs({ wire, offerUndo, show }: NoteActsDeps) {
  /** An act that changed these notes. `still` = the note has what the act wrote. */
  function offer(message: string, ids: readonly LogicalId[], still: (r: AnnotationRecord) => boolean, undo: () => void) {
    if (ids.length === 0) return;
    const among = new Set<string>(ids);
    offerUndo({ message: () => (wire.notes().some((r) => among.has(r.logicalId) && still(r)) ? message : null), undo: () => { undo(); show(ids[0]!); } });
  }
  return {
    move(ids: readonly LogicalId[], to: Reading | null) {
      const id = to?.id ?? null, isThere = (r: AnnotationRecord) => (r.reading ?? null) === id;
      const were = new Map(wire.notes().map((r) => [r.logicalId, r.reading ?? null]));
      const moved = wire.changeNotes(ids, (r) => (isThere(r) ? null : { reading: id }));
      offer(`Moved ${many(moved.length)} to “${to?.name ?? "General notes"}”.`, moved, isThere,
        () => wire.changeNotes(moved, (r) => (isThere(r) ? { reading: were.get(r.logicalId) ?? null } : null)));
    },
    /** `typed` = one tag, or several with commas between them, as in the form of one note. */
    tag(ids: readonly LogicalId[], typed: string) {
      const tags = [...new Set(typed.split(",").map((t) => t.trim().replace(/^#/, "")).filter(Boolean))];
      const added = new Map<string, string[]>();
      const tagged = wire.changeNotes(ids, (r) => {
        const has = tagsOf(r), fresh = tags.filter((t) => !has.includes(t));
        if (fresh.length === 0) return null;
        added.set(r.logicalId, fresh);
        return { body: [...bodies(r), ...fresh.map((value) => ({ type: "TextualBody" as const, value, purpose: "tagging" as const }))] };
      });
      const own = (r: AnnotationRecord, b: W3CBody) => added.get(r.logicalId)!.some((t) => isTag(b, t));
      offer(`Added ${tags.map((t) => `#${t}`).join(" ")} to ${many(tagged.length)}.`, tagged, (r) => bodies(r).some((b) => own(r, b)),
        () => wire.changeNotes(tagged, (r) => (bodies(r).some((b) => own(r, b)) ? { body: bodies(r).filter((b) => !own(r, b)) } : null)));
    },
    remove(ids: readonly LogicalId[]) {
      if (ids.length === 0) return;
      const putBack = wire.removeNotes(ids);
      offerUndo({ message: () => `Deleted ${many(ids.length)}.`, undo: () => { putBack(); show(ids[0]!); } });
    },
  };
}
