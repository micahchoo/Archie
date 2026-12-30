// An item gets another file: a better scan, or a longer cut of a film (ADR-0036). Every place on it keeps its share of the
// picture. For a scan of the same thing in another size, that is the same place on the thing.
import type { W3CTarget } from "../wadm/types.js";
import { scaleMediaFragmentValue, scaleTarget, type ScaleOutcome, type SelectorScale } from "./rescale.js";
import { shownPart } from "./section-part.js";

export interface PictureSize { width?: number | undefined; height?: number | undefined }

/** 1% of the longer side: what a crop of a few pixels, or the rounding of a smaller copy, changes. */
const SAME_SHAPE = 0.01;
/** Null when one of the sizes is not known. */
function scaleOf(from: PictureSize, to: PictureSize): SelectorScale | null {
  return from.width && from.height && to.width && to.height ? { sx: to.width / from.width, sy: to.height / from.height } : null;
}
/** Do the places stay on what they mark? Not known counts as no. */
export function hasSameShape(from: PictureSize, to: PictureSize): boolean {
  const scale = scaleOf(from, to);
  return scale !== null && Math.abs(scale.sx / scale.sy - 1) <= SAME_SHAPE;
}

/** A place on the picture `from` on the picture `to`. With a size that is not known it stays as it is. What cannot be read
 *  comes back as it was, with `unscalable`. */
export const onOtherPicture = {
  target(target: W3CTarget, from: PictureSize, to: PictureSize): ScaleOutcome<W3CTarget> {
    const scale = scaleOf(from, to);
    return scale ? scaleTarget(target, scale) : { value: target };
  },
  /** The same for the part that a section shows. */
  fragment(start: string, from: PictureSize, to: PictureSize): ScaleOutcome<string> {
    const scale = scaleOf(from, to), part = shownPart(start);
    if (!scale || (scale.sx === 1 && scale.sy === 1)) return { value: start };
    return part === undefined ? { value: start, unscalable: "the shape cannot be read" } : scaleMediaFragmentValue(part, scale);
  },
};
