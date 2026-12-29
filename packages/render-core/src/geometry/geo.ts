// Pure spherical Web-Mercator (EPSG:3857) ↔ image-pixel affine for an XYZ basemap mounted as a bounded
// OSD pixel raster (geo-annotation extension; DESIGN.md steel thread). This is the ONLY new math the
// extension adds — used solely at the author-input and read-out edges; everything downstream operates on
// the image-pixel coordinates unchanged.
//
// The basemap's full-resolution extent is a `tileSize·2^maxZoom` px square (the slippy-map world at its
// deepest zoom). A lng/lat maps to a pixel in that square by the standard slippy-map projection, so an
// annotation persisted as an ordinary image-pixel selector stays anchored to geography across zoom/pan
// FOR FREE (annotorious already re-anchors pixel coords on every OSD viewport event — that IS the
// coordinate-sync atlasdraw needed MapLibre for, already shipped here in pixel space).

import type { TileSourceDescriptor, XyzTileSource } from "../iiif/resolve.js";
import { wholeObjectFlagOf } from "../query/published.js";
import type { GeoAnchor, W3CAnnotation } from "../wadm/types.js";
import { isWholeObjectFor } from "./coverage.js";
import { parseMediaFragment } from "./mediafragment.js";
import { selectorOf, type AnnotationLike, type Box, type Point } from "./selector.js";

/** What a list says of a note that `isLostOnMap`. */
export const NO_MARK_ON_MAP = "No mark on the map: its place is in percent, which only fits a picture";

/** A note whose place is in percent counts from the edges of a picture (Media Fragments URI 1.0, 4.2.2). A map is a cut of
 *  the world, and nothing in the note says which one was meant. A note on all of it needs no place. */
export function isLostOnMap(note: AnnotationLike & { wholeObject?: boolean }, item: { tileSource?: TileSourceDescriptor } | undefined): boolean {
  const selector = selectorOf(note);
  return item?.tileSource?.kind === "xyz" && selector?.type === "FragmentSelector" && parseMediaFragment(selector.value).unit === "percent" && !isWholeObjectFor(selector, 0, 0, note.wholeObject ?? wholeObjectFlagOf(note as W3CAnnotation));
}

export interface LngLat {
  lng: number;
  lat: number;
}

/** Geographic bounds of a Map's extent — `[west, south, east, north]` (ADR-0015). */
export type LngLatBounds = [west: number, south: number, east: number, north: number];

/** The Web-Mercator latitude limit — beyond ±this the projection diverges (the square map clips here). */
export const MERCATOR_MAX_LAT = 85.05112878;

type Extentish = Pick<XyzTileSource, "tileSize" | "maxZoom">;

/** Full-resolution pixel edge of the basemap (the slippy world size at `maxZoom`). */
export function mercatorExtent(d: Extentish): number {
  return (d.tileSize ?? 256) * 2 ** d.maxZoom;
}

const clampLat = (lat: number): number => Math.max(-MERCATOR_MAX_LAT, Math.min(MERCATOR_MAX_LAT, lat));

/** lng/lat → image pixel (top-left origin) on the full-extent basemap. */
export function lngLatToPixel(ll: LngLat, d: Extentish): Point {
  const S = mercatorExtent(d);
  const lat = clampLat(ll.lat);
  const siny = Math.sin((lat * Math.PI) / 180);
  const x = ((ll.lng + 180) / 360) * S;
  const y = (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * S;
  return { x, y };
}

/** image pixel → lng/lat (the inverse of lngLatToPixel). */
export function pixelToLngLat(p: Point, d: Extentish): LngLat {
  const S = mercatorExtent(d);
  const lng = (p.x / S) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * p.y) / S;
  const lat = (180 / Math.PI) * Math.atan(Math.sinh(n));
  return { lng, lat };
}

// ---- Bounded extent (ADR-0015) ----
// "Bounded" is realized as a RECTANGLE over the bounds-independent world-pixel space, NOT a remapped tile
// pyramid: the projection + tile-URL math stay the verified whole-world code (R8 dissolves), and a stored
// coordinate's pixel is independent of how the extent is framed — re-framing (Q8) never moves it.

type BoundedDescriptor = Extentish & { bounds?: LngLatBounds };

/**
 * The Map extent's rectangle in full-resolution WORLD-pixel space — the region OSD frames the viewport to,
 * and the bridge to region-local pixels (subtract x/y). Absent bounds = the whole world (`0,0,S,S`).
 */
export function regionPixelRect(d: BoundedDescriptor): Box {
  const S = mercatorExtent(d);
  if (!d.bounds) return { x: 0, y: 0, w: S, h: S };
  const [west, south, east, north] = d.bounds;
  const tl = lngLatToPixel({ lng: west, lat: north }, d); // NW corner = top-left
  const br = lngLatToPixel({ lng: east, lat: south }, d); // SE corner = bottom-right
  return { x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y };
}

/** The centre lng/lat of a geo anchor — bbox midpoint or polygon vertex mean. The one coordinate a
 *  readout shows for a region (Q5/Q7); used in Studio (note list) and the Viewer (opened note). */
export function geoCenter(g: GeoAnchor): LngLat {
  if (g.type === "bbox") return { lng: (g.west + g.east) / 2, lat: (g.south + g.north) / 2 };
  const cs = g.coordinates;
  const n = cs.length || 1;
  return { lng: cs.reduce((s, c) => s + c[0], 0) / n, lat: cs.reduce((s, c) => s + c[1], 0) / n };
}

/** Format a lng/lat for a UI readout, e.g. `51.5074°, -0.1276°` (lat first, the geographic convention). */
export function formatLngLat(ll: LngLat, dp = 4): string {
  return `${ll.lat.toFixed(dp)}°, ${ll.lng.toFixed(dp)}°`;
}

/**
 * The one tile that shows most of a Map's area and least of the rest: its picture in a grid. The deepest tile that holds
 * all of the area is no good answer, because an edge of the tiles goes through London, and that tile is the world.
 */
export function areaTile(d: BoundedDescriptor & { minZoom?: number }): { z: number; x: number; y: number } {
  const size = d.tileSize ?? 256, top = d.minZoom ?? 0;
  let best = { z: top, x: 0, y: 0 }, bestShare = 0;
  if (!d.bounds) return best;
  for (let z = top; z <= d.maxZoom; z++) {
    const { x: left, y: up, w, h } = regionPixelRect({ tileSize: size, maxZoom: z, bounds: d.bounds });
    if (Math.max(w, h) > 3 * size) break; // from here on a tile shows less and less of it
    for (let x = Math.floor(left / size); x * size < left + w; x++) for (let y = Math.floor(up / size); y * size < up + h; y++) {
      const both = (Math.min(left + w, (x + 1) * size) - Math.max(left, x * size)) * (Math.min(up + h, (y + 1) * size) - Math.max(up, y * size));
      const share = (both / (w * h)) * Math.sqrt(both / size ** 2); // how much of the area, and how little else
      if (share > bestShare && x >= 0 && y >= 0 && x < 2 ** z && y < 2 ** z) [best, bestShare] = [{ z, x, y }, share];
    }
  }
  return best;
}

/** Does no part of this place lie in the area? A new area does not move a note, but a visitor cannot get to this one. */
export function isOutside(g: GeoAnchor, [west, south, east, north]: LngLatBounds): boolean {
  const lngs = g.type === "bbox" ? [g.west, g.east] : g.coordinates.map((c) => c[0]), lats = g.type === "bbox" ? [g.south, g.north] : g.coordinates.map((c) => c[1]);
  return Math.max(...lngs) < west || Math.min(...lngs) > east || Math.max(...lats) < south || Math.min(...lats) > north;
}
