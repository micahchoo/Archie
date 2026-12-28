// The small picture of a note in a list: the part of the item that the note is on. The author's list and the visitor's
// show the same part.
import type { Box } from "./selector.js";

const LEAST = 0.22; // a smaller part of a thumbnail is a blur, and says less than the part with what is around it
const AROUND = 1.3;

/** Where the thumbnail of an item goes in a frame (`shape` = width / height), so that the frame shows the part that the
 *  note is on, and where the mark of that part goes. In parts of the frame. Without a part, the whole item is in it. */
export function pictureOf(box: Box | null, width: number, height: number, shape: number): { image: Box; mark: Box | null } {
  const part = box ?? { x: 0, y: 0, w: width, h: height };
  const least = box ? LEAST * Math.max(width, height) : 0, around = box ? AROUND : 1;
  const w = Math.max(part.w * around, part.h * around * shape, least), h = w / shape;
  const from = (start: number, size: number, seen: number, all: number) =>
    seen >= all ? (all - seen) / 2 : Math.min(Math.max(start + size / 2 - seen / 2, 0), all - seen);
  const x = from(part.x, part.w, w, width), y = from(part.y, part.h, h, height);
  return {
    image: { x: -x / w, y: -y / h, w: width / w, h: height / h },
    mark: box && { x: (box.x - x) / w, y: (box.y - y) / h, w: box.w / w, h: box.h / h },
  };
}

/** A box in parts of its frame, as the style of an element in that frame. */
export function placeIn({ x, y, w, h }: Box): string {
  const pc = (n: number) => `${Math.round(n * 1e4) / 100}%`;
  return `left:${pc(x)};top:${pc(y)};width:${pc(w)};height:${pc(h)}`;
}
