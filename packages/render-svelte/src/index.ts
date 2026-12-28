// @render/svelte — thin Svelte adapter over @render/mount (ADR-0002 / Q-2).
// Owns reactivity; binds Svelte state to the imperative ReadSurface. <500 LOC budget =
// logic-leak detector: anything non-trivial belongs in @render/core or @render/mount.
//
// The components are imported directly (tsc can't resolve .svelte; the app's svelte toolchain handles it):
// `@render/svelte/ReadCanvas.svelte` shows notes (the Viewer), `@render/svelte/Canvas.svelte` also draws them
// (Studio). Both are thin over CanvasView.svelte. The binding + far-band dot LOGIC lives in
// createCanvasController + createDotLayer (plain TS, tested).
//
// The re-exports below are DEPENDENCY HYGIENE, not bundle deferral: the viewer depends on
// @render/core + @render/svelte but NOT @render/mount directly (pinned by apps/viewer/fixtures/
// fixture-reach.test.ts — a direct dep would need an optimizeDeps.include entry), so it reaches
// mount's named pieces through this barrel. Keep only what consumers actually import — a re-export
// with no live importer is fiction (the @render/core text fns used to ride here; every app imports
// them straight from @render/core, so they were pruned 2026-08-07).

// Re-export the marker-style type so adapter consumers (the viewer) needn't depend on @render/mount directly.
export type { MarkerStyle, FrameOverlay } from "@render/mount/read";
// Scale cue (Archie-93fd) — same re-export boundary as above: the viewer formats Canvas's `onzoom`
// ratio with the SAME function studio imports straight from @render/mount, without adding that
// package as a direct viewer dependency.
export { formatZoomRatio } from "@render/mount/read";
