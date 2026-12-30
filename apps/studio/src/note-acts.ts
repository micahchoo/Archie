// What an author does to several notes at once: the same acts as on one note. Each is one stored change with one Undo,
// which takes back only what the act wrote and nobody changed since.
import { tagsOf, type AnnotationRecord, type LogicalId, type Reading, type W3CBody } from "@render/core";
import { atCommas } from "./commas.js";
import type { Act } from "./undo-line.svelte.js";
import type { NotesChange, UndoWire } from "./undo-wire.js";

export interface NoteActsDeps {
  wire: Pick<UndoWire, "notes" | "changeNotes" | "removeNotes">;
  offerUndo: (act: Act) => void;
  /** Bring a note that came back into view. */
  show: (id: string) => void;
}

const many = (n: number) => (n === 1 ? "1 note" : `${n} notes`);
const bodies = (r: AnnotationRecord): W3CBody[] => (r.body === undefined ? [] : Array.isArray(r.body) ? r.body : [r.body]);

export function createNoteActs({ wire, offerUndo, show }: NoteActsDeps) {
  function offer(message: string, { ids, isLeft, undo }: NotesChange) {
    if (ids.length > 0) offerUndo({ message: () => (isLeft() ? message : null), undo: () => { undo(); show(ids[0]!); } });
  }
  return {
    move(ids: readonly LogicalId[], to: Reading | null) {
      const id = to?.id ?? null;
      const change = wire.changeNotes(ids, (r) => ((r.reading ?? null) === id ? null : { reading: id }));
      offer(`Moved ${many(change.ids.length)} to “${to?.name ?? "General notes"}”.`, change);
    },
    /** `typed` = one tag, or several with commas between them, as in the form of one note. */
    tag(ids: readonly LogicalId[], typed: string) {
      const tags = [...new Set(atCommas(typed).map((t) => t.replace(/^#/, "")).filter(Boolean))];
      const change = wire.changeNotes(ids, (r) => {
        const has = tagsOf(r), fresh = tags.filter((t) => !has.includes(t));
        return fresh.length === 0 ? null : { body: [...bodies(r), ...fresh.map((value) => ({ type: "TextualBody" as const, value, purpose: "tagging" as const }))] };
      });
      offer(`Added ${tags.map((t) => `#${t}`).join(" ")} to ${many(change.ids.length)}.`, change);
    },
    remove(ids: readonly LogicalId[]) {
      if (ids.length === 0) return;
      const putBack = wire.removeNotes(ids);
      offerUndo({ message: () => `Deleted ${many(ids.length)}.`, undo: () => { putBack(); show(ids[0]!); } });
    },
  };
}
