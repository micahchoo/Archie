import { beforeEach, expect, it, vi } from "vitest";
import type { GeoAnchor } from "@render/core";
import { lastMapArea, notesOutside, rememberMapArea, type Bounds } from "./map-area.js";

const kept = new Map<string, string>();
beforeEach(() => { kept.clear(); vi.stubGlobal("localStorage", { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) }); });

const WORLD = [-180, -85, 180, 85], PORTUGAL: Bounds = [-9.6, 36.9, -6.1, 42.2];
it("the first map starts with the whole world, and the next one with the area of the last", () => {
  expect(lastMapArea()).toEqual(WORLD);
  rememberMapArea({ kind: "xyz", template: "t", maxZoom: 14, bounds: PORTUGAL });
  expect(lastMapArea()).toEqual(PORTUGAL);
});
it("what is no area is not used", () => {
  for (const bad of ["", "{", "[1,2,3]", "[5,0,1,2]", "[null,0,1,2]"]) { kept.set("archie.mapArea.v1", bad); expect(lastMapArea()).toEqual(WORLD); }
});
it("names the notes that a new area does not show, and never a note on all of the map", () => {
  const at = (lng: number, lat: number): GeoAnchor => ({ type: "bbox", west: lng, east: lng + 0.1, south: lat, north: lat + 0.1 });
  const lisbon = { geo: at(-9.2, 38.7) }, paris = { geo: at(2.3, 48.8) }, whole = {};
  expect(notesOutside([lisbon, paris, whole], PORTUGAL)).toEqual([paris]);
});
