// A picture is turned by a quarter, and every place on it stays on the thing that it marks.
//
// The pattern is rescale.ts: the same shapes, and the same answer for what it cannot do (`unscalable`, with the value as
// it came). But this result is stored and not only published, so it must be exact: four turns, or one there and one
// back, give the first numbers again. Nothing is rounded, except the noise that a computer adds to decimals.
import type { W3CSelector, W3CSpecificResource, W3CTarget } from "../wadm/types.js";
import { XYWH_UNIT_RE } from "./mediafragment.js";
import { shownPart } from "./section-part.js";
import { attribute, less, type Pair as Point } from "./svg-grammar.js";
import { turnPath, turnTransform } from "./turn-path.js";
import { CONTAINER_TAGS, ELEMENT_RE, POINTS_TAGS, type ScaleOutcome } from "./rescale.js";

/** 1 = clockwise (to the right), -1 = counter-clockwise. */
export type Quarter = 1 | -1;

/** Where a point of a `width` × `height` picture is after the turn. */
const turnPoint = ([x, y]: Point, width: number, height: number, quarter: Quarter): Point => (quarter === 1 ? [less(height, y), x] : [y, less(width, x)]);
type Box = [x: number, y: number, w: number, h: number];
const turnBox = ([x, y, w, h]: Box, width: number, height: number, quarter: Quarter): Box => (quarter === 1 ? [less(height, y, h), x, h, w] : [y, less(width, x, w), h, w]);

/** Turn the box in a media fragment. A time beside it stays. Also for the part of a picture that a section shows. */
export function turnFragment(value: string, width: number, height: number, quarter: Quarter): ScaleOutcome<string> {
  const part = shownPart(value);
  if (part === undefined) return { value, unscalable: "the shape cannot be read" };
  let unscalable: string | undefined;
  const next = part.split("&").map((dimension) => {
    const d = dimension.trim();
    if (!d.startsWith("xywh=")) return dimension;
    const m = d.match(XYWH_UNIT_RE);
    if (!m) { unscalable = `unparseable spatial fragment: ${d}`; return dimension; }
    const [w, h] = m[1] === "percent" ? [100, 100] : [width, height];
    return `xywh=${m[1] ? `${m[1]}:` : ""}${turnBox(m.slice(2, 6).map(Number) as Box, w, h, quarter).join(",")}`;
  });
  return unscalable === undefined ? { value: next.join("&") } : { value, unscalable };
}

/** The numbers of an element, and the same after the turn. What is not there counts as 0. */
type Turned = (at: (name: string) => number, turn: { point: (p: Point) => Point; box: (b: Box) => Box }) => Record<string, number>;
const SHAPES: Readonly<Record<string, { reads: readonly string[]; turned: Turned }>> = {
  rect: { reads: ["x", "y", "width", "height", "rx", "ry"], turned: (at, { box }) => {
    const [x, y, width, height] = box([at("x"), at("y"), at("width"), at("height")]);
    return { x, y, width, height, rx: at("ry"), ry: at("rx") };
  } },
  circle: { reads: ["cx", "cy", "r"], turned: (at, { point }) => { const [cx, cy] = point([at("cx"), at("cy")]); return { cx, cy }; } },
  ellipse: { reads: ["cx", "cy", "rx", "ry"], turned: (at, { point }) => { const [cx, cy] = point([at("cx"), at("cy")]); return { cx, cy, rx: at("ry"), ry: at("rx") }; } },
  line: { reads: ["x1", "y1", "x2", "y2"], turned: (at, { point }) => {
    const [x1, y1] = point([at("x1"), at("y1")]), [x2, y2] = point([at("x2"), at("y2")]);
    return { x1, y1, x2, y2 };
  } },
};

/** Give an attribute another value. Null when it is not there, or when `next` cannot read it. */
function rewrite(attrs: string, name: string, next: (value: string) => string | null): string | null {
  const m = attrs.match(attribute(name)), value = m && next(m[3]!);
  return m && value !== null ? attrs.replace(m[0], () => `${m[1]}${m[2]}${value}${m[2]}`) : null;
}
/** Null when a number is not a plain one. */
function turnShape(tag: string, attrs: string, turn: { point: (p: Point) => Point; box: (b: Box) => Box }): string | null {
  const shape = SHAPES[tag]!;
  const was = new Map(shape.reads.map((name) => [name, attrs.match(attribute(name))?.[3]?.trim()]));
  // SVG takes one round corner for both when only one is there, so the pair changes nothing.
  if (tag === "rect" && (was.get("rx") === undefined) !== (was.get("ry") === undefined)) for (const name of ["rx", "ry"]) was.set(name, was.get("rx") ?? was.get("ry"));
  if ([...was.values()].some((v) => v !== undefined && (v === "" || !Number.isFinite(Number(v))))) return null;
  let out = attrs;
  for (const [name, n] of Object.entries(shape.turned((of) => Number(was.get(of) ?? 0), turn))) {
    if (attribute(name).test(out)) out = out.replace(attribute(name), (_all, before: string, quote: string) => `${before}${quote}${n}${quote}`);
    else if (n !== 0) { const end = out.match(/\s*\/?\s*$/)!.index!; out = `${out.slice(0, end)} ${name}="${n}"${out.slice(end)}`; }
  }
  return out;
}
function turnPoints(attrs: string, point: (p: Point) => Point): string | null {
  const m = attrs.match(attribute("points"));
  if (!m) return null;
  const parts = m[3]!.split(/([\s,]+)/); // with what stands between them, which stays
  const places = parts.flatMap((part, i) => (i % 2 === 0 && part !== "" ? [i] : []));
  if (places.length < 6 || places.length % 2 || places.some((i) => !Number.isFinite(Number(parts[i])))) return null;
  for (let i = 0; i < places.length; i += 2) {
    const [x, y] = point([Number(parts[places[i]!]), Number(parts[places[i + 1]!])]);
    parts[places[i]!] = String(x);
    parts[places[i + 1]!] = String(y);
  }
  return attrs.replace(m[0], `${m[1]}${m[2]}${parts.join("")}${m[2]}`);
}

function turnSvg(value: string, width: number, height: number, quarter: Quarter): ScaleOutcome<string> {
  const no = (unscalable: string) => ({ value, unscalable });
  const turn = { point: (p: Point) => turnPoint(p, width, height, quarter), box: (b: Box) => turnBox(b, width, height, quarter) };
  let shapes = 0, wrong: string | undefined;
  const next = value.replace(ELEMENT_RE, (_all: string, name: string, came: string) => {
    const tag = name.toLowerCase();
    const attrs = rewrite(came, "transform", (text) => turnTransform(text, width, height, quarter, turn.point)) ?? (came.match(attribute("transform")) ? null : came);
    if (attrs === null) { wrong ??= "the transform cannot be read"; return ""; }
    if (CONTAINER_TAGS.has(tag)) return `<${name}${attrs}`;
    shapes++;
    const turned = tag === "path" ? rewrite(attrs, "d", (d) => turnPath(d, turn.point))
      : POINTS_TAGS.has(tag) ? turnPoints(attrs, turn.point) : SHAPES[tag] ? turnShape(tag, attrs, turn) : null;
    if (turned === null) wrong ??= `<${tag}> cannot be turned`;
    return `<${name}${turned ?? attrs}`;
  });
  return wrong !== undefined ? no(wrong) : shapes === 0 ? no("SVG selector carries no geometry") : { value: next };
}

function turnSelector(selector: W3CSelector, width: number, height: number, quarter: Quarter): ScaleOutcome<W3CSelector> {
  const { value, unscalable } = selector.type === "FragmentSelector" ? turnFragment(selector.value, width, height, quarter)
    : selector.type === "SvgSelector" ? turnSvg(selector.value, width, height, quarter)
    : { value: "", unscalable: `unknown selector ${(selector as { type?: string }).type}` };
  return unscalable !== undefined ? { value: selector, unscalable } : { value: { ...selector, value } as W3CSelector };
}

/** The target of a note on a `width` × `height` picture, after that picture is turned. */
export function turnTarget(target: W3CTarget, width: number, height: number, quarter: Quarter): ScaleOutcome<W3CTarget> {
  if (typeof target === "string" || target.selector === undefined) return { value: target };
  const many = Array.isArray(target.selector);
  const turned = (many ? target.selector as W3CSelector[] : [target.selector as W3CSelector]).map((one) => turnSelector(one, width, height, quarter));
  const unscalable = turned.find((t) => t.unscalable !== undefined)?.unscalable;
  if (unscalable !== undefined) return { value: target, unscalable };
  return { value: { ...target, selector: many ? turned.map((t) => t.value) : turned[0]!.value } satisfies W3CSpecificResource };
}

/** A picture as one copy of a library has it. `turned` counts quarters to the right since it came; absent = 0. */
export interface TurnedPicture { width?: number; height?: number; turned?: 1 | 2 | 3 }

/** `value` after `quarters` more to the right, 0 to 3. */
function turnBy<T>(one: (value: T, width: number, height: number, quarter: Quarter) => ScaleOutcome<T>, first: T, { width = 0, height = 0 }: TurnedPicture, quarters: number): ScaleOutcome<T> {
  const steps: Quarter[] = quarters === 3 ? [-1] : Array.from({ length: quarters }, () => 1);
  let value = first, [w, h] = [width, height];
  for (const quarter of steps) {
    const next = one(value, w, h, quarter);
    if (next.unscalable !== undefined) return { value: first, unscalable: next.unscalable };
    value = next.value;
    [w, h] = [h, w];
  }
  return (width && height) || value === first ? { value } : { value: first, unscalable: "the size of the picture is not known" };
}

/**
 * For a join of two copies of a library, one of which turned a picture (ADR-0033). The caller takes the difference of
 * `of` for the two items, 0 to 3, and brings each place that comes to the other side. `item` is the item that the place
 * comes from. What cannot be turned comes back as it was, with `unscalable`, and is then in the wrong place.
 */
export const pictureTurns = {
  of: (item: TurnedPicture): number => item.turned ?? 0,
  target: (target: W3CTarget, item: TurnedPicture, quarters: number): ScaleOutcome<W3CTarget> => turnBy(turnTarget, target, item, quarters),
  fragment: (value: string, item: TurnedPicture, quarters: number): ScaleOutcome<string> => turnBy(turnFragment, value, item, quarters),
};
