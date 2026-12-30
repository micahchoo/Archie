// Move a tile or a row to another place with the pointer. Pointer events and not the browser's own drag and drop: that
// one does not work by touch, and it scrolls a long page slowly or not at all. (SectionList does the same for sections.)
import { END } from "./overview-selection.js";

export interface OrderDrag {
  id: string;
  /** The item before which it lands, or END. */
  before: string;
  /** Where the mark between two items is, in the window. */
  mark: { left: number; top: number; width: number; height: number };
  x: number;
  y: number;
}

const START_AFTER = 6; // px: less is a press with an unsteady hand
const EDGE = 80, FASTEST = 70; // px from the edge where the page starts to move; px per frame at the edge

export function createOrderDrag(o: {
  /** The element that holds the items. Each has `data-row`. */
  items: () => HTMLElement | null | undefined;
  /** Items lie side by side, not only one under the other. */
  across: () => boolean;
  /** How far down the bar covers the page. */
  top: () => number;
  ondrop: (id: string, before: string) => void;
}) {
  let drag = $state.raw<OrderDrag | null>(null);
  let start: { id: string; x: number; y: number; el: HTMLElement; pointer: number } | null = null;
  let at = { x: 0, y: 0 };
  let frame = 0;

  const isRow = (el: Element | null | undefined): el is HTMLElement => el instanceof HTMLElement && el.dataset.row !== undefined;
  function place(): Pick<OrderDrag, "before" | "mark"> | null {
    const root = o.items(), across = o.across();
    const rows = root?.querySelectorAll<HTMLElement>("[data-row]");
    const first = rows?.[0], last = rows?.[rows.length - 1];
    if (!root || !first || !last) return null;
    let row = document.elementFromPoint(at.x, at.y)?.closest<HTMLElement>("[data-row]") ?? null;
    if (row && !root.contains(row)) row = null;
    let after = false;
    if (row) {
      const r = row.getBoundingClientRect();
      after = across ? at.x > r.left + r.width / 2 : at.y > r.top + r.height / 2;
    } else {
      const f = first.getBoundingClientRect(), l = last.getBoundingClientRect();
      if (at.y > l.bottom || (across && at.y > l.top && at.x > l.right)) { row = last; after = true; }
      else if (at.y < f.top || (across && at.y < f.bottom && at.x < f.left)) row = first;
      else return null; // in a gap: it stays where it was
    }
    const r = row.getBoundingClientRect(), next = row.nextElementSibling;
    return {
      before: !after ? row.dataset.row! : isRow(next) ? next.dataset.row! : END,
      mark: across
        ? { left: after ? r.right + 6 : r.left - 9, top: r.top, width: 3, height: r.height }
        : { left: r.left, top: (after ? r.bottom : r.top) - 1, width: r.width, height: 3 },
    };
  }

  function look() {
    if (!start) return;
    const to = place() ?? (drag && { before: drag.before, mark: drag.mark });
    drag = { id: start.id, before: to?.before ?? start.id, mark: to?.mark ?? { left: 0, top: 0, width: 0, height: 0 }, ...at };
  }
  /** Near the edge of the window the page moves, faster the nearer. */
  function follow() {
    if (!drag) return;
    const above = o.top() + EDGE - at.y, below = at.y - (innerHeight - EDGE);
    const by = above > 0 ? -above : below > 0 ? below : 0;
    if (by !== 0) {
      const was = scrollY;
      scrollBy(0, Math.sign(by) * Math.max(3, Math.min(1, Math.abs(by) / EDGE) ** 2 * FASTEST));
      if (scrollY !== was) look();
    }
    frame = requestAnimationFrame(follow);
  }

  function move(e: PointerEvent) {
    if (!start || e.pointerId !== start.pointer) return;
    at = { x: e.clientX, y: e.clientY };
    if (!drag) {
      if (Math.hypot(at.x - start.x, at.y - start.y) < START_AFTER) return;
      start.el.setPointerCapture(e.pointerId); // also outside the window
      look();
      frame = requestAnimationFrame(follow);
    } else look();
  }
  function end(e: PointerEvent) {
    if (!start || e.pointerId !== start.pointer) return;
    const done = e.type === "pointerup" ? drag : null;
    stop();
    if (done) o.ondrop(done.id, done.before);
  }
  function key(e: KeyboardEvent) {
    if (e.key !== "Escape" || !drag) return;
    e.preventDefault();
    e.stopPropagation();
    stop(true);
  }
  /** The press that ends a drag is not a click on the item. */
  function noClick(e: MouseEvent) { e.preventDefault(); e.stopPropagation(); }
  function stop(pressed = false) {
    if (drag) {
      addEventListener("click", noClick, { capture: true, once: true });
      const clicks = () => setTimeout(() => removeEventListener("click", noClick, { capture: true }));
      if (pressed) addEventListener("pointerup", clicks, { once: true }); // the button is still down
      else clicks();
    }
    cancelAnimationFrame(frame);
    start = null;
    drag = null;
    removeEventListener("pointermove", move);
    removeEventListener("pointerup", end);
    removeEventListener("pointercancel", end);
    removeEventListener("keydown", key, true);
  }

  return {
    get now(): OrderDrag | null { return drag; },
    down(e: PointerEvent, id: string) {
      if (e.button !== 0 || start) return;
      start = { id, x: e.clientX, y: e.clientY, el: e.currentTarget as HTMLElement, pointer: e.pointerId };
      addEventListener("pointermove", move);
      addEventListener("pointerup", end);
      addEventListener("pointercancel", end);
      addEventListener("keydown", key, true);
    },
    /** For the page, when its items change under the drag. The button is still down then too. */
    stop: () => stop(true),
  };
}
