// What a new map starts with, and what a new area does to the notes of a map.
import { isOutside, type AnnotationRecord, type XyzTileSource } from "@render/core";
import { safeGet, safeSet } from "./persisted.js";

export type Bounds = NonNullable<XyzTileSource["bounds"]>;

/** The one basemap: its tiles need no key, and its terms permit an embed in a static site. A map stores its own template
 *  and credit, so a change here never touches a map that already exists. */
export const BASEMAP = { name: "OpenStreetMap", template: "https://tile.openstreetmap.org/{z}/{x}/{y}.png", attribution: "© OpenStreetMap contributors" };
export const REGIONS: readonly { name: string; bounds: Bounds }[] = [
  { name: "Whole world", bounds: [-180, -85, 180, 85] },
  { name: "Europe", bounds: [-11, 35, 32, 60] },
  { name: "Greater London", bounds: [-0.51, 51.28, 0.33, 51.69] },
  { name: "Contiguous US", bounds: [-125, 24, -66, 50] },
];

const LAST = "archie.mapArea.v1";
/** Maps of one author are mostly of one place. The first one starts with the whole world. */
export function lastMapArea(): Bounds {
  try {
    const b: unknown = JSON.parse(safeGet(LAST) ?? "null");
    if (Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && b[0] < b[2] && b[1] < b[3]) return b as unknown as Bounds;
  } catch { /* not ours */ }
  return REGIONS[0]!.bounds;
}
export function rememberMapArea({ bounds }: XyzTileSource): void {
  if (bounds) safeSet(LAST, JSON.stringify(bounds));
}

/** The notes with a place that no part of the area shows. They stay as they are. */
export const notesOutside = <T extends Pick<AnnotationRecord, "geo">>(notes: readonly T[], bounds: Bounds): T[] => notes.filter((n) => n.geo && isOutside(n.geo, bounds));
