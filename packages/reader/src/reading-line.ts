// Which section of a scrolled column is the one that is read: the one on a line across the column. In the middle of the text
// the line is in the middle of the column. At the ends the column cannot bring a section there, so the line starts at the top
// of the column and ends at its foot, and between them each section has its turn, also a short first one.
//
// PRIOR ART: CSS Overflow 5, "scroll markers", spreads the places that a scroller cannot reach over its two ends, for the same
// reason. scrollama and quire have a line that stands still, in an IntersectionObserver: a section that is on it from the
// start never "comes in", and so it was passed over.

/** The parts of a column, in px: how much of it is in view, and how far it can scroll. */
export interface Column { view: number; max: number }

/** Near an end the line moves this much faster than the text. */
const pace = ({ view, max }: Column): number => Math.max(1, view / max);

/** Where the line is in the text, once the column has scrolled to `top`. */
export function lineAt(top: number, column: Column): number {
  const { view, max } = column;
  if (max <= 0) return 0;
  return top + (top <= max / 2 ? Math.min(top * pace(column), view / 2) : Math.max(view - (max - top) * pace(column), view / 2));
}

/** The other way: how far to scroll for the line to be at `line`. */
export function topFor(line: number, column: Column): number {
  const { view, max } = column;
  if (max <= 0) return 0;
  const each = 1 + pace(column);
  return line <= (max + view) / 2 ? Math.max(line / each, line - view / 2) : Math.min(max - (max + view - line) / each, line - view / 2);
}
