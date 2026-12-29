// The part of an item that a section shows: always a media fragment (Section.start). Studio stored the SVG of an outline
// there for a time, when a section was made from a note, and libraries and sites have such sections. They stay as they
// are stored; who shows, publishes or turns one reads it with `shownPart`.
// Prior art: IIIF Presentation 3.0, 5.4 and 6: the `start` of a Range is a canvas with a fragment, which cannot be a shape.
import { parsePolygonPoints, polygonBBox } from "./selector.js";
import { readyForShapes } from "./shapes-on-demand.js";

const isShape = (start: string): boolean => start.trimStart().startsWith("<");
const at = (n: number) => Math.round(n * 100) / 100;

/** `start`, with the box round it when it is a shape. Undefined, which is the whole item, when the shape cannot be read. */
export function shownPart(start: string | undefined): string | undefined {
  if (start === undefined || !isShape(start)) return start;
  const points = parsePolygonPoints(start), box = points && polygonBBox(points);
  return box ? `xywh=${at(box.x)},${at(box.y)},${at(Math.max(1, box.w))},${at(Math.max(1, box.h))}` : undefined;
}

/** Load what `shownPart` needs for the shapes of other programs, when one of `starts` has one. */
export const readyForParts = (starts: readonly (string | undefined)[]): Promise<void> =>
  readyForShapes(starts.flatMap((value) => (value !== undefined && isShape(value) ? [{ target: { selector: { type: "SvgSelector", value } } }] : [])));

/** Sections as a visitor gets them. */
export async function withParts<S extends { start?: string }>(sections: readonly S[]): Promise<S[]> {
  await readyForParts(sections.map((s) => s.start));
  return sections.map((s) => {
    const start = shownPart(s.start);
    if (start === s.start) return s;
    const { start: _shape, ...rest } = s;
    return (start === undefined ? rest : { ...rest, start }) as S;
  });
}
