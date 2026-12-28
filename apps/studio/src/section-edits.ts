// What an author does to the narrative's sections. Everything goes by id: the place of a section changes.
import type { Section } from "@render/core";
import type { ObjectMeta } from "./store.js";
import type { Act } from "./undo-line.svelte.js";
import { putBack } from "./removal.js";

export interface SectionEditsDeps {
  sections: () => readonly Section[];
  objects: () => readonly ObjectMeta[];
  write: (sections: Section[]) => void;
  /** Say what was lost, with the way back. */
  offerUndo: (act: Act) => void;
  /** Bring a section that came back under the author's hands. */
  show: (sectionId: string) => void;
}

/**
 * The item that a new section after `above` shows. A section with a view is close reading, which goes on with the
 * same item. A section with a whole item is one of a series, which goes on with the next item that no section
 * shows yet. When every item is shown, the item stays.
 */
export function itemForNewSection(sections: readonly Section[], above: Section | undefined, objects: readonly { id: string }[]): string | undefined {
  const at = objects.findIndex((o) => o.id === above?.objectId);
  if (above?.start && at >= 0) return above.objectId;
  const used = new Set(sections.map((s) => s.objectId));
  const next = [...objects.slice(at + 1), ...objects.slice(0, at + 1)].find((o) => !used.has(o.id));
  return next?.id ?? objects[Math.max(at, 0)]?.id;
}

export const newSectionId = () => `s-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;

export function createSectionEdits(deps: SectionEditsDeps) {
  const { sections, objects, write, offerUndo, show } = deps;
  const patch = (id: string, change: (s: Section) => Section) => write(sections().map((s) => (s.id === id ? change(s) : s)));
  const update = (id: string, fields: Partial<Section>) => patch(id, (s) => ({ ...s, ...fields }));
  /** Show an item, with a view on it or whole. A view has a meaning only on the item it was drawn on (ADR-0005). */
  const setShown = (id: string, objectId: string, start?: string) =>
    patch(id, ({ start: _old, ...rest }) => ({ ...rest, objectId, ...(start ? { start } : {}) }));

  return {
    update,
    /** Returns the id of the new section, or undefined when the exhibit has no item to show with it. */
    add(at: number, seed: Partial<Section> = {}): string | undefined {
      const all = sections();
      const objectId = seed.objectId ?? itemForNewSection(all, all[at - 1], objects());
      if (!objectId) return undefined;
      const id = seed.id ?? newSectionId();
      write([...all.slice(0, at), { title: `Section ${all.length + 1}`, ...seed, id, objectId }, ...all.slice(at)]);
      return id;
    },
    remove(id: string) {
      const before = [...sections()];
      const at = before.findIndex((s) => s.id === id);
      if (at < 0) return;
      write(before.filter((s) => s.id !== id));
      offerUndo({
        message: () => `Removed section “${before[at]!.title || `Section ${at + 1}`}”.${before.length === 1 ? " The exhibit opens with its media again." : ""}`,
        undo: () => { write(putBack(sections(), before, new Set([id]))); show(id); },
      });
    },
    reorder(ids: readonly string[]) {
      const all = sections();
      if (ids.every((id, i) => id === all[i]?.id)) return;
      write(ids.map((id) => all.find((s) => s.id === id)!));
    },
    /** Show another item, or the same one whole. A view that is lost by it can be brought back. */
    showWhole(id: string, objectId: string) {
      const was = sections().find((s) => s.id === id);
      if (!was || (was.objectId === objectId && !was.start)) return;
      setShown(id, objectId);
      const old = objects().find((o) => o.id === was.objectId);
      if (!was.start || !old) return;
      const part = old.mediaType === "sound" || old.mediaType === "video" ? "moment" : "area";
      offerUndo({
        message: () => `The ${part} that this section showed on ${old.label} is removed.`,
        undo: () => { setShown(id, was.objectId, was.start); show(id); },
      });
    },
  };
}
