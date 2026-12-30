import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { expect, it } from "vitest";
import { UNUSED_BY_READER, withoutUnusedParts } from "../openseadragon-parts.mjs";

const whole = readFileSync(createRequire(new URL("../../../packages/render-mount/package.json", import.meta.url)).resolve("openseadragon"), "utf8");
/** The library as a page has it, with only as much of a browser as it asks for while it loads. */
function load(source: string): Record<string, unknown> {
  const element = { style: {}, getContext: () => null, appendChild() {}, setAttribute() {}, addEventListener() {}, removeEventListener() {} };
  const module = { exports: {} as Record<string, unknown> };
  const page = { module, exports: module.exports, console, navigator: { appName: "Netscape", appVersion: "5", userAgent: "" }, location: { search: "", protocol: "https:" },
    document: { documentElement: element, body: element, createElement: () => element, addEventListener() {}, removeEventListener() {} }, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout, URLSearchParams };
  runInNewContext(source, Object.assign(page, { window: page }));
  return module.exports;
}

const gone = ["Button", "ButtonGroup", "ButtonState", "HTMLDrawer", "OsmTileSource", "ReferenceStrip", "TileSourceCollection", "TmsTileSource", "ZoomifyTileSource"];
it.each([
  ["Studio never makes", undefined, gone],
  ["the Viewer never makes", UNUSED_BY_READER, [...gone, "WebGLDrawer"]],
])("leaves out what %s, and nothing else", (_, unused, missing) => {
  const all = Object.keys(load(whole)), left = new Set(Object.keys(load(withoutUnusedParts(whole, unused))));
  expect(all.filter((name) => !left.has(name)).sort()).toEqual([...missing].sort());
});

it("says so when a version of OpenSeadragon has its parts under other names", () => {
  expect(() => withoutUnusedParts(whole.replace("OpenSeadragon - WebGLDrawer", "OpenSeadragon - GpuDrawer"), UNUSED_BY_READER)).toThrow(/WebGLDrawer/);
});
