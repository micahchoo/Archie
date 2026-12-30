// What an author does to the narrative's sections. Everything goes by id: the place of a section changes.
// Each act is a step for Undo. One without a step is worse than none at all: Ctrl+Z would reach past it, to an older act.
import type { Section } from "@render/core";
import type { ObjectMeta } from "./store.js";
import type { Act } from "./undo-line.svelte.js";
import { inOrderOf } from "./overview-selection.js";
import { putBack } from "./removal.js";
import { placesSince } from "./turned-places.js";

/** The sections of one exhibit in one library. When another is open, it has none and takes none. */
export interface SectionEditsDeps {
  sections: () => readonly Section[];
  objects: () => readonly ObjectMeta[];
  write: (sections: Section[]) => void;
  /** Say what was done, with the way back, and give the keyboard to that. "stay": the keyboard stays where it is, for an act
   *  that is done again and again. "silent": no line, because the author sees the act where it is done. */
  offerUndo: (act: Act, how?: "stay" | "silent") => void;
  /** Bring a section that came back under the author's hands. */
  show: (sectionId: string) => void;
}

/** The item that a new section after `above` shows: the first that no section shows. When every item is shown, the
 *  one of the section above, which goes on with it. */
export function itemForNewSection(sections: readonly Section[], above: Section | undefined, objects: readonly { id: string }[]): string | undefined {
  const used = new Set(sections.map((s) => s.objectId));
  return (objects.find((o) => !used.has(o.id)) ?? objects.find((o) => o.id === above?.objectId) ?? objects[0])?.id;
}

export const newSectionId = () => `s-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;

const FIELDS = ["title", "prose", "objectId", "start"] as const;
type Field = (typeof FIELDS)[number];
type Fields = { [F in Field]?: string | undefined };
/** No text is the same as an empty one. */
const agree = (a: Fields, b: Fields, fields: readonly Field[]) => fields.every((f) => (a[f] || "") === (b[f] || ""));

export function createSectionEdits(deps: SectionEditsDeps) {
  const { sections, objects, write, offerUndo, show } = deps;
  const find = (id: string) => sections().find((s) => s.id === id);
  const named = (s: Section, at: number) => (s.title ? `section “${s.title}”` : `section ${at + 1}`);
  const put = (id: string, fields: Fields) => write(sections().map((s) => {
    if (s.id !== id) return s;
    const { start, ...rest } = { ...s, ...fields };
    return (start ? { ...rest, start } : rest) as Section;
  }));

  /** Change some fields of one section. Undo and Redo do so only while these fields are as the act left them. */
  function change(id: string, to: Fields, message: string, how?: "silent") {
    const was = find(id), fields = Object.keys(to) as Field[];
    if (!was) return;
    put(id, to);
    if (agree(was, to, fields)) return;
    const from = Object.fromEntries(fields.map((f) => [f, was[f]])) as Fields, since = placesSince();
    const ofNow = (part: Fields): Fields => (part.objectId === undefined ? part : since.section(part as Fields & { objectId: string; start?: string }));
    const swap = (left: Fields, right: Fields) => {
      const now = find(id);
      if (!now || !agree(now, ofNow(left), fields)) return;
      put(id, ofNow(right));
      show(id);
    };
    offerUndo({
      message: () => { const now = find(id); return now && agree(now, ofNow(to), fields) ? message : null; },
      undo: () => swap(to, from),
      redo: () => swap(from, to),
    }, how);
  }
  const placeOf = (id: string) => sections().findIndex((s) => s.id === id);

  return {
    /** What the author wrote or set in a section. A view is stored with its item: it has a meaning only there (ADR-0005). */
    update(id: string, { title, prose, start }: Fields) {
      const s = find(id), at = placeOf(id);
      if (!s) return;
      if (start !== undefined) change(id, { objectId: s.objectId, start }, `Changed what ${named(s, at)} shows.`, "silent");
      if (title !== undefined) change(id, { title }, `Changed the title of ${named(s.title ? s : { ...s, title }, at)}.`, "silent");
      if (prose !== undefined) change(id, { prose }, `Changed the text of ${named(s, at)}.`, "silent");
    },
    /** Returns the id of the new section, or undefined when the exhibit has no item to show with it. */
    add(at: number, seed: Partial<Section> = {}): string | undefined {
      const all = sections();
      const objectId = seed.objectId ?? itemForNewSection(all, all[at - 1], objects());
      if (!objectId) return undefined;
      const id = seed.id ?? newSectionId(), made: Section = { title: "", ...seed, id, objectId };
      const after = [...all.slice(0, at), made, ...all.slice(at)], beside = all[at - 1] ?? all[at], since = placesSince();
      write(after);
      offerUndo({
        message: () => { const now = find(id); return now && agree(now, since.section(made), FIELDS) ? `Added ${named(made, at)}.` : null; },
        undo: () => { write(sections().filter((s) => s.id !== id)); if (beside) show(beside.id); },
        redo: () => { write(putBack(sections(), after.map(since.section), new Set([id]))); show(id); },
      }, "silent");
      return id;
    },
    remove(id: string) {
      const before = [...sections()];
      const at = before.findIndex((s) => s.id === id);
      if (at < 0) return;
      const take = () => write(sections().filter((s) => s.id !== id));
      take();
      const since = placesSince();
      offerUndo({
        message: () => (find(id) ? null : `Removed section “${before[at]!.title || `Section ${at + 1}`}”.${before.length === 1 ? " The exhibit opens with its media again." : ""}`),
        undo: () => { write(putBack(sections(), before.map(since.section), new Set([id]))); show(id); },
        redo: take,
      });
    },
    /** Put the sections in this order, because the author moved this one. */
    reorder(ids: readonly string[], movedId: string) {
      const before = [...sections()];
      if (ids.every((id, i) => id === before[i]?.id)) return;
      const after = ids.map((id) => before.find((s) => s.id === id)!), at = ids.indexOf(movedId);
      write(after);
      const to = (order: readonly Section[]) => { write(inOrderOf(sections(), order)); show(movedId); };
      offerUndo({
        message: () => (placeOf(movedId) >= 0 && inOrderOf(sections(), before).some((s, i) => s !== sections()[i])
          ? `Moved ${named(after[at]!, before.indexOf(after[at]!))} to place ${at + 1} of ${ids.length}.` : null),
        undo: () => to(before),
        redo: () => to(after),
      }, "stay");
    },
    /** Show another item, or the same one whole. A view that is lost by it is named. */
    showWhole(id: string, objectId: string) {
      const was = find(id);
      if (!was || (was.objectId === objectId && !was.start)) return;
      const old = objects().find((o) => o.id === was.objectId), to = { objectId, start: undefined };
      if (!was.start || !old) return change(id, to, `Changed what ${named(was, placeOf(id))} shows.`, "silent");
      const part = old.mediaType === "sound" || old.mediaType === "video" ? "moment" : "area";
      change(id, to, `The ${part} that this section showed on ${old.label} is removed.`);
    },
  };
}
