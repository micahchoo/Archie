import { describe, it, expect } from "vitest";
import { geoLabelOf, geoForTarget, placeLabel, selectorValue } from "./geo-notes.js";
import { geoBasemap } from "../../viewer/fixtures/geo.js";
import { lngLatToPixel, type AnnotationRecord, type W3CTarget } from "@render/core";

// geo-notes.ts — the pure geo selector math lifted out of App.svelte. The load-bearing property is the
// pixel↔lng/lat round-trip over a region: a note drawn at a city's pixel reports that city's lng/lat.

const rectTarget = (x: number, y: number, w: number, h: number): W3CTarget => ({
  type: "SpecificResource", source: "https://archie.demo/geo-map/canvas/m1",
  selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value: `xywh=pixel:${x},${y},${w},${h}` },
});
const rec = (target: W3CTarget, geo?: AnnotationRecord["geo"]): AnnotationRecord =>
  ({ logicalId: "n1", rev: "r1", lastEditor: "anon", target, ...(geo ? { geo } : {}) } as unknown as AnnotationRecord);

describe("geo-notes", () => {
  it("returns null off a Map (no tileSource)", () => {
    expect(geoLabelOf(rec(rectTarget(0, 0, 10, 10)), undefined)).toBeNull();
    expect(geoForTarget(rectTarget(0, 0, 10, 10), undefined)).toBeUndefined();
  });

  it("geoLabelOf recovers a city's lng/lat from its pixel-selector centre (round-trip)", () => {
    const london = { lng: -0.1276, lat: 51.5074 };
    const W = 140;
    const p = lngLatToPixel(london, geoBasemap);
    const x = Math.round(p.x - W / 2), y = Math.round(p.y - W / 2);
    const label = geoLabelOf(rec(rectTarget(x, y, W, W)), geoBasemap);
    expect(label).not.toBeNull();
    // lat first; whole-pixel rounding at zoom 6 costs up to ~0.01°
    const [lat, lng] = label!.split(", ").map(parseFloat);
    expect(lat).toBeCloseTo(london.lat, 1);
    expect(lng).toBeCloseTo(london.lng, 1);
  });

  it("placeLabel says why a place in percent has no mark on a map, and nothing of it on a picture", () => {
    const target = rectTarget(0, 0, 0, 0) as { selector: { value: string } };
    target.selector.value = "xywh=percent:10,10,20,20";
    expect(placeLabel(rec(target as unknown as W3CTarget), { tileSource: geoBasemap })).toMatch(/^No mark on the map: /);
    expect(placeLabel(rec(target as unknown as W3CTarget), {})).toBeNull();
  });

  it("geoLabelOf prefers stored geo-truth (bbox) over the pixel selector", () => {
    const r = rec(rectTarget(0, 0, 10, 10), { type: "bbox", west: 10, south: 20, east: 30, north: 40 });
    // centre of the bbox = lng 20, lat 30
    const label = geoLabelOf(r, geoBasemap);
    expect(label).toBe("30.0000°, 20.0000°");
  });

  it("geoLabelOf reads a stored polygon's vertex mean, and falls back to the selector when it has no vertices", () => {
    const target = rectTarget(0, 0, 10, 10);
    const triangle = rec(target, { type: "polygon", coordinates: [[10, 20], [20, 20], [30, 50]] });
    expect(geoLabelOf(triangle, geoBasemap)).toBe("30.0000°, 20.0000°");
    const empty = rec(target, { type: "polygon", coordinates: [] });
    expect(geoLabelOf(empty, geoBasemap)).toBe(geoLabelOf(rec(target), geoBasemap));
  });

  it("geoForTarget turns a drawn box into a bbox anchor (NW/SE corners)", () => {
    const anchor = geoForTarget(rectTarget(100, 100, 200, 200), geoBasemap);
    expect(anchor?.type).toBe("bbox");
    if (anchor?.type === "bbox") {
      // West < East and South < North (a well-formed bounding box, north-up tiles).
      expect(anchor.west).toBeLessThan(anchor.east);
      expect(anchor.south).toBeLessThan(anchor.north);
    }
  });

  it("selectorValue extracts the fragment value, '' when absent", () => {
    expect(selectorValue(rec(rectTarget(1, 2, 3, 4)))).toBe("xywh=pixel:1,2,3,4");
    expect(selectorValue(rec({ type: "SpecificResource", source: "x" } as W3CTarget))).toBe("");
  });
});
