// Geo affine correctness (geo-annotation extension; DESIGN.md R8 — the real coordinate-sync risk: a pin
// at a known lng/lat must map to a stable image pixel and round-trip exactly, or pins drift on zoom).
import { describe, it, expect } from "vitest";
import {
  mercatorExtent, lngLatToPixel, pixelToLngLat, formatLngLat, MERCATOR_MAX_LAT,
  regionPixelRect, areaTile, isOutside, type LngLatBounds,
} from "./geo.js";

const d = { tileSize: 256, maxZoom: 6 }; // S = 256 · 2^6 = 16384

describe("mercatorExtent", () => {
  it("is tileSize · 2^maxZoom", () => {
    expect(mercatorExtent(d)).toBe(16384);
    expect(mercatorExtent({ maxZoom: 0 })).toBe(256); // default tileSize 256, whole world in one tile
  });
});

describe("lngLatToPixel — corners + centre of the Web-Mercator square", () => {
  const S = mercatorExtent(d);
  it("maps the NW corner (−180, +maxLat) to (0, 0)", () => {
    const p = lngLatToPixel({ lng: -180, lat: MERCATOR_MAX_LAT }, d);
    expect(p.x).toBeCloseTo(0, 3);
    expect(p.y).toBeCloseTo(0, 3);
  });
  it("maps (0, 0) to the centre", () => {
    const p = lngLatToPixel({ lng: 0, lat: 0 }, d);
    expect(p.x).toBeCloseTo(S / 2, 6);
    expect(p.y).toBeCloseTo(S / 2, 6);
  });
  it("maps the SE corner (+180, −maxLat) to (S, S)", () => {
    const p = lngLatToPixel({ lng: 180, lat: -MERCATOR_MAX_LAT }, d);
    expect(p.x).toBeCloseTo(S, 3);
    expect(p.y).toBeCloseTo(S, 3);
  });
});

describe("round-trip — pixel→lngLat∘lngLat→pixel is identity (the anchoring guarantee)", () => {
  const cities = [
    { lng: -0.1276, lat: 51.5074 }, // London
    { lng: -74.006, lat: 40.7128 }, // New York
    { lng: 139.6917, lat: 35.6895 }, // Tokyo
    { lng: 36.8219, lat: -1.2921 }, // Nairobi (southern hemisphere)
  ];
  for (const c of cities) {
    it(`round-trips ${c.lng},${c.lat}`, () => {
      const back = pixelToLngLat(lngLatToPixel(c, d), d);
      expect(back.lng).toBeCloseTo(c.lng, 6);
      expect(back.lat).toBeCloseTo(c.lat, 6);
    });
  }
  it("is extent-independent (same lng/lat at maxZoom 3 vs 12 round-trips identically)", () => {
    const c = { lng: 12.4924, lat: 41.8902 }; // Rome
    for (const maxZoom of [3, 12]) {
      const back = pixelToLngLat(lngLatToPixel(c, { maxZoom }), { maxZoom });
      expect(back.lng).toBeCloseTo(c.lng, 6);
      expect(back.lat).toBeCloseTo(c.lat, 6);
    }
  });
});

describe("formatLngLat", () => {
  it("renders lat first, degrees, fixed precision", () => {
    expect(formatLngLat({ lng: -0.1276, lat: 51.5074 })).toBe("51.5074°, -0.1276°");
  });
});

// ---- Bounded extent (ADR-0015) — the Phase-1 keystone R8 corpus ----

describe("regionPixelRect — Map extent → world-pixel rectangle", () => {
  const S = mercatorExtent(d); // 16384
  it("absent bounds = the whole world", () => {
    expect(regionPixelRect(d)).toEqual({ x: 0, y: 0, w: S, h: S });
  });
  it("whole-world bounds ≈ the whole world", () => {
    const r = regionPixelRect({ ...d, bounds: [-180, -MERCATOR_MAX_LAT, 180, MERCATOR_MAX_LAT] });
    expect(r.x).toBeCloseTo(0, 3);
    expect(r.y).toBeCloseTo(0, 3);
    expect(r.w).toBeCloseTo(S, 3);
    expect(r.h).toBeCloseTo(S, 3);
  });
  it("a sub-region rect equals its NW/SE corner projections, with positive area", () => {
    const bounds: LngLatBounds = [-0.5, 51.3, 0.3, 51.7]; // ~London
    const r = regionPixelRect({ ...d, bounds });
    const tl = lngLatToPixel({ lng: -0.5, lat: 51.7 }, d);
    const br = lngLatToPixel({ lng: 0.3, lat: 51.3 }, d);
    expect(r).toEqual({ x: tl.x, y: tl.y, w: br.x - tl.x, h: br.y - tl.y });
    expect(r.w).toBeGreaterThan(0);
    expect(r.h).toBeGreaterThan(0);
  });
});

// ---- One picture for a Map: the tile that looks most like its area ----

describe("areaTile", () => {
  const at = (bounds?: LngLatBounds, maxZoom = 14) => { const { z, x, y } = areaTile({ maxZoom, ...(bounds ? { bounds } : {}) }); return `${z}/${x}/${y}`; };
  it("is the whole world for a map of the world, and for one without an area", () => {
    expect([at(), at([-180, -85, 180, 85])]).toEqual(["0/0/0", "0/0/0"]);
  });
  it("is another one for each area, also where an edge of the tiles goes through it", () => {
    const tiles = { europe: at([-11, 35, 32, 60]), japan: at([128, 30, 146, 46]), london: at([-0.51, 51.28, 0.33, 51.69]), us: at([-125, 24, -66, 50]) };
    expect(tiles).toEqual({ europe: "3/4/2", japan: "5/28/12", london: "9/255/170", us: "1/0/0" });
  });
  it("goes no deeper than the map does", () => expect(at([2.35, 48.85, 2.351, 48.851], 5)).toBe("5/16/11"));
});

describe("isOutside", () => {
  const portugal: LngLatBounds = [-9.6, 36.9, -6.1, 42.2];
  it("is true only for a place that has no part in the area", () => {
    expect(isOutside({ type: "bbox", west: -9.2, south: 38.6, east: -9, north: 38.8 }, portugal)).toBe(false); // Lisbon
    expect(isOutside({ type: "bbox", west: -7, south: 38, east: -3, north: 41 }, portugal)).toBe(false); // over the border
    expect(isOutside({ type: "polygon", coordinates: [[2, 48], [3, 48], [3, 49]] }, portugal)).toBe(true); // Paris
  });
});

it("another area moves no place: Lisbon is at the same pixel on a map of Europe and on one of Portugal", () => {
  const lisbon = { lng: -9.14, lat: 38.72 }, europe = { tileSize: 256, maxZoom: 14, bounds: [-11, 35, 32, 60] as LngLatBounds };
  expect(lngLatToPixel(lisbon, { ...europe, bounds: [-9.6, 36.9, -6.1, 42.2] } as typeof europe)).toEqual(lngLatToPixel(lisbon, europe));
});
