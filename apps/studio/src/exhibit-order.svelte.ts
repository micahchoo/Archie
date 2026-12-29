// How the library page moves its exhibits: by a drag, and to a position by its number. It is not in the start of Studio: it
// loads when the page shows the order that visitors get, or when Select starts (LibraryHome.svelte).
import OrderMark from "./OrderMark.svelte";
import PositionForm from "./PositionForm.svelte";
import { createOrderDrag } from "./order-drag.svelte.js";
import { moveBlock, moveToPlace } from "./overview-selection.js";

export { OrderMark, PositionForm };

export interface ExhibitOrderDeps {
  /** The person's own exhibits, in the library order. */
  exhibits: () => readonly { id: string; slug: string }[];
  chosen: () => ReadonlySet<string>; // slugs
  nameOf: (slug: string) => string;
  /** The element that holds the cards, whether they lie side by side, and how far down the bar covers the page. */
  list: () => HTMLElement | undefined;
  across: () => boolean;
  top: () => number;
  onreorder: (ids: string[], moved: { slug: string; message: string }) => void;
}

export function createExhibitOrder(o: ExhibitOrderDeps) {
  const ids = () => o.exhibits().map((e) => e.id);
  const chosen = () => new Set(o.exhibits().filter((e) => o.chosen().has(e.slug)).map((e) => e.id));
  /** What travels: the chosen ones if this is one of them, else only this. */
  const block = (id: string): ReadonlySet<string> => { const all = chosen(); return all.has(id) ? all : new Set([id]); };
  function reorder(next: string[], moving: ReadonlySet<string>) {
    const now = ids();
    if (next.every((id, i) => id === now[i])) return;
    const at = next.findIndex((id) => moving.has(id)), { slug } = o.exhibits().find((e) => e.id === next[at])!;
    o.onreorder(next, { slug, message: `${moving.size === 1 ? `“${o.nameOf(slug)}”` : `${moving.size} exhibits`} moved to position ${at + 1}.` });
  }
  const drag = createOrderDrag({
    items: o.list, across: o.across, top: o.top,
    ondrop: (id, before) => { const moving = block(id); reorder(moveBlock(ids(), moving, before), moving); },
  });
  return {
    drag,
    /** Where the drag would put it, in words. */
    get place(): string {
      if (!drag.now) return "";
      const moving = block(drag.now.id);
      return `${moving.size > 1 ? `${moving.size} exhibits to position` : "Position"} ${moveBlock(ids(), moving, drag.now.before).findIndex((id) => moving.has(id)) + 1}`;
    },
    moveChosen(place: number) { const moving = chosen(); reorder(moveToPlace(ids(), moving, place), moving); },
  };
}
