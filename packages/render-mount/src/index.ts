// @render/mount — framework-free vanilla mount layer (ADR-0002 / Q-2).
//
// Wires OpenSeadragon + Annotorious headless into the imperative MountSurface contract; a
// framework adapter (@render/svelte) drives it. The spike-0001 module-1 delamination: anvil's
// $effect/$state selection reactivity is inverted into setSelected + onSelect here.
//
// package.json says `"sideEffects": false`, so a bundler drops each module here that an importer does not
// use. That keeps Annotorious and PixiJS out of the embed and out of Studio's startup. The cost: a module
// that exists only for its effect (`import "./setup.js"`, a CSS import) is dropped WITHOUT an error. If
// you must add one, list its file under `sideEffects`, as render-core does for text/sanitize.ts.

// The imperative mount-surface contract (declared in ./surface to avoid a circular import).
export type { MountSurface, ReadSurface, SelectionId, DrawTool, MarkerStyle, FrameOverlay } from "./surface.js";

// Real OSD + Annotorious wiring (P1-2).
export { createMount } from "./mount.js";

// Native-fetch escape hatch (Archie-fada): the desktop app injects a Tauri-native fetcher so a remote
// image / IIIF info.json opens on CORS-restricted / redirecting hosts. NativeFetch is the injected
// contract the studio implements.
export { type NativeFetch } from "./osd-open.js";

// The read-only mount is NOT here: an app that only shows notes imports `@render/mount/read` (read.ts), which
// cannot reach the drawing code above.

// Scale cue (Archie-93fd): the "3.2×" zoom-magnitude formatter, paired with MountSurface.getZoomRatio
// (surface.ts) — the ONE place both apps' canvas chrome derive the SAME text for the SAME ratio.
export { formatZoomRatio } from "@render/core";
export { outlineByDragging, outlineIsBegun } from "./drawing-gestures.js";

// Zoom band (worklist 1.1): the ratio→coarse-band thresholds. The mount stamps the band on the
// container dataset AND a host can call this to weight marks by band through the style channel
// (Archie-a6fb — the CSS that read the dataset was inert against the WebGL mark layer).
export { zoomBand, type ZoomBand } from "@render/core";

// Marker dots (Archie-c1d9): the pure geometry behind the far-band dot layer, which Canvas plots from
// markerScreenRects + rectCenter.
export { rectCenter, type ScreenRect } from "./marker-dots.js";
export type { SmallPicture } from "./picture.js";
