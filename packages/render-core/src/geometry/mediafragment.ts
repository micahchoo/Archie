// Spatiotemporal media-fragment selectors (ADR-0006, Wave 2 — VIDEO). A video annotation targets a
// region on a frame OVER a time window: `xywh=<unit>:x,y,w,h` AND `t=start,end`, joined by `&`
// (W3C Media Fragments). Image = xywh only; audio = t only; video = both. Pure + headless-tested.
// Donor selector model: osd-audio-video video-canvas.html:772 (`t=start,end&xywh=percent:...`).
//
// Why a new parser: `parseFragmentXYWH` anchors `^xywh=…$` (won't match a combined value) and
// `parseTimeFragment` chokes on the trailing `&xywh=…`. This splits the `&`-separated dimensions
// first, then hands time to parseTimeFragment; xywh has its own parser here because it must also
// accept `percent:`, which parseFragmentXYWH refuses.
import type { Box } from "./selector.js";
import { parseTimeFragment, timeFragmentValue, type TimeRange } from "../av/time.js";
import type { W3CFragmentSelector } from "../wadm/types.js";

/** The W3C Media Fragments conformance IRI — the `conformsTo` every media-fragment selector carries.
 *  One literal so every selector (image rect, AV time, transcript cue) agrees. */
export const MEDIA_FRAGS_CONFORMS_TO = "http://www.w3.org/TR/media-frags/";

/** Wrap a media-fragment value string (`xywh=…` / `t=…` / combined) into the canonical
 *  W3C FragmentSelector object — the single builder both apps + the transcript adapter route through,
 *  so the `{type, conformsTo, value}` shape is minted in exactly one place (ADR-0006). */
export function fragmentSelector(value: string): W3CFragmentSelector {
  return { type: "FragmentSelector", conformsTo: MEDIA_FRAGS_CONFORMS_TO, value };
}

/** Coordinate unit of a spatial fragment: `pixel` (images) or `percent` (video — frame-size-independent). */
export type FragmentUnit = "pixel" | "percent";

export interface MediaFragment {
  /** Spatial region (xywh). Absent for an audio / time-only selector. */
  box?: Box;
  /** Unit of `box`. Defaults to `pixel` (the W3C default when no prefix is given). */
  unit?: FragmentUnit;
  /** Temporal window (t=). Absent for an image / space-only selector. */
  time?: TimeRange;
}

export const XYWH_UNIT_RE = /^xywh=(?:(pixel|percent):)?(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/;

function parseXYWHUnit(dim: string): { box: Box; unit: FragmentUnit } | null {
  const m = dim.match(XYWH_UNIT_RE);
  if (!m) return null;
  const [x, y, w, h] = [Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
  if ([x, y, w, h].some((n) => !Number.isFinite(n))) return null;
  return { box: { x, y, w, h }, unit: (m[1] as FragmentUnit | undefined) ?? "pixel" };
}

/**
 * Parse a (possibly combined) media-fragment value into its spatial + temporal parts. Accepts
 * `xywh=…`, `t=…`, and spatiotemporal `t=…&xywh=…` in ANY order. Returns `{}` when neither
 * dimension parses — the caller decides whether an empty fragment is meaningful (a whole-object beat).
 */
export function parseMediaFragment(value: string): MediaFragment {
  const out: MediaFragment = {};
  if (typeof value !== "string") return out;
  for (const dim of value.trim().split("&")) {
    const d = dim.trim();
    if (d.startsWith("xywh=")) {
      const sp = parseXYWHUnit(d);
      if (sp) { out.box = sp.box; out.unit = sp.unit; }
    } else if (d.startsWith("t=")) {
      const t = parseTimeFragment(d);
      if (t) out.time = t;
    }
  }
  return out;
}

/** Parse all media-fragment selector values on an annotation target.
 * WADM permits `target.selector` to be either one selector or an array. Keeping this
 * normalization here makes AV readers agree on the same selector-array contract. */
export function mediaFragmentOfAnnotation(annotation: { target?: unknown } | undefined): MediaFragment {
  const target = annotation?.target as { selector?: unknown } | undefined;
  const raw = Array.isArray(target?.selector) ? target.selector : target?.selector ? [target.selector] : [];
  const out: MediaFragment = {};
  for (const selector of raw) {
    const value = (selector as { value?: unknown } | undefined)?.value;
    if (typeof value !== "string") continue;
    const parsed = parseMediaFragment(value);
    if (parsed.box) {
      out.box = parsed.box;
      if (parsed.unit) out.unit = parsed.unit;
    }
    if (parsed.time) out.time = parsed.time;
  }
  return out;
}

/**
 * Serialize a spatiotemporal selector value: `t=start,end` then `xywh=<unit>:x,y,w,h`, joined by `&`
 * (the donor order). Either part may be omitted — a time-only (audio) or space-only (image) selector.
 * The write-side inverse of parseMediaFragment.
 */
export function mediaFragmentValue(frag: MediaFragment): string {
  const parts: string[] = [];
  if (frag.time) parts.push(timeFragmentValue(frag.time.start, frag.time.end));
  if (frag.box) parts.push(`xywh=${frag.unit ?? "pixel"}:${frag.box.x},${frag.box.y},${frag.box.w},${frag.box.h}`);
  return parts.join("&");
}
