// Reading marker style — ONE source for the numbers Studio and Viewer both hand-rolled
// (0.18 fill / 0.95 stroke / 2px, × emphasis modifiers), now carrying the COMPARING regime
// (P-2 grill Q2 / archie-ux Q-2): with 2+ readings visible every mark drops to OUTLINE-ONLY —
// stroke colour keeps reading identity, no fill blend can lie about it; solo-on-hover restores
// one reading's fill. Pure: colour + emphasis + display state in, style numbers out.

import { emphasisModifiers } from "./published.js";
import type { Reading } from "../model/model.js";
import type { Emphasis, W3CAnnotation } from "../wadm/types.js";

/** The colour of a note in no reading: a general note. No reading may be offered it. */
export const BASE_MARKER = "#3A8C5D";

/** Annotation id → its Reading's colour, for ONE object's notes grouped by reading id. A note on no
 *  reading (or on a colourless one) is absent, which keeps the base layer base-coloured. */
export function colourByAnnotationId(readings: readonly Reading[], byReading: Record<string, W3CAnnotation[]>): Record<string, string> {
  const m: Record<string, string> = {};
  for (const r of readings) {
    if (!r.colour) continue;
    for (const a of byReading[r.id] ?? []) if (a.id) m[a.id] = r.colour;
  }
  return m;
}

/** Structurally compatible with @render/mount's MarkerStyle (core cannot import mount). */
export interface MarkerStyleSpec {
  fill: string;
  fillOpacity: number;
  stroke: string;
  strokeOpacity: number;
  strokeWidth: number;
  pin?: MarkerPin;
}

export interface MarkerDisplayState {
  /** 2+ readings visible — the comparison optical regime (outline-only). */
  comparing?: boolean;
  /** This mark's reading is being soloed (rail-row hover) — its fill returns while others stay outlines. */
  soloed?: boolean;
  /** THIS note is hovered in a list (per-note solo) — its mark lights up: fill returns even while
   *  comparing, presence boosted (fill 0.32 / stroke 1.0 / width 3) so the eye finds it. */
  highlighted?: boolean;
}

const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

// ---------------------------------------------------------------------------
// Screen-space modulations (Archie-a6fb) — layered ON TOP of readingMarkerStyle.
//
// The zoom-band weighting and arrival pulse used to be CSS on `.a9s-annotation`,
// but Annotorious 3 renders marks to a WebGL canvas with NO per-shape SVG node
// (probe 2026-07-19), so that CSS matched zero elements for a month. Both are
// reimplemented here as PURE post-modulations of the base style spec — the apps
// feed the base `readingMarkerStyle` output through these and hand the result to
// the same DrawingStyleExpression (setStyle) channel, so they COMPOSE with the
// comparing/solo/highlight regime instead of a competing style pass.
// ---------------------------------------------------------------------------

/** Coarse zoom band (the ONE ratio→band contract — was @render/mount's zoomBand; the mount now
 *  re-exports this definition so the studio can derive the band without importing the mount's OSD
 *  graph, and no second copy of the thresholds can drift). far ≈ fit-width, near = inside-a-mark
 *  territory. */
export type ZoomBand = "far" | "mid" | "near";

/** The outlines a pin can have. A reading has one of its own, so that colour is not the only thing that tells two
 *  readings apart (WCAG 1.4.1). The circle is for the notes of no reading. */
export type PinShape = "circle" | "square" | "diamond" | "triangle" | "hexagon";
/** A small plate with a note's number, the same at its mark on the picture and at its row in a list. */
export interface MarkerPin { text: string; shape: PinShape }
export const PIN_RADIUS = 11;
/** Each outline round (0,0), in px. */
export const PIN_PATH: Record<PinShape, string> = {
  circle: "M-10,0a10,10 0 1,0 20,0a10,10 0 1,0 -20,0Z",
  square: "M-9,-9H9V9H-9Z",
  diamond: "M0,-13L13,0L0,13L-13,0Z",
  triangle: "M0,-14L14,10H-14Z",
  hexagon: "M-6,-10.5H6L12,0L6,10.5H-6L-12,0Z",
};

/** Band for a zoom ratio (current zoom / home zoom). ≤1.25 = far (around fit-width), ≤4 = mid,
 *  beyond = near (inside-a-mark territory). Non-finite ratios are far (treat unknown as fit-width). */
export function zoomBand(ratio: number): ZoomBand {
  if (!Number.isFinite(ratio) || ratio <= 1.25) return "far";
  return ratio <= 4 ? "mid" : "near";
}

/** The far-band dot layer shows ONLY at `far` (fit-width, marks are tiny → need a location signal);
 *  at `mid`/`near` the real shapes carry the signal, so the dots hide. The ONE band→visibility rule
 *  (was @render/mount's marker-dots — moved beside zoomBand so the studio's dot solver derives both
 *  band and visibility from one module without importing the mount's OSD graph). */
export function dotsVisibleForBand(band: ZoomBand): boolean {
  return band === "far";
}

/** Weight a mark by how far the reader has zoomed IN. At fit-width (`far`) a mark is a few pixels
 *  and needs PRESENCE — heavier stroke. Inside a mark (`near`) the outline should RECEDE off the
 *  pixels (echoes the retired `opacity: 0.45` CSS). `mid` is the authored resting weight. Post-
 *  modulation, so it stacks on comparing/solo/highlight without re-deriving colour or emphasis. */
export function withZoomBand(spec: MarkerStyleSpec, band: ZoomBand): MarkerStyleSpec {
  if (band === "far") {
    return { ...spec, strokeWidth: spec.strokeWidth * 1.5 };
  }
  if (band === "near") {
    return { ...spec, strokeOpacity: clamp01(spec.strokeOpacity * 0.5), fillOpacity: clamp01(spec.fillOpacity * 0.5) };
  }
  return spec;
}

/** Default arrival-pulse duration (ms) — the sweep from full emphasis back to the resting weight. */
export const ARRIVAL_PULSE_MS = 1400;

/** Arrival-pulse decay envelope: intensity 1 at arrival, easing out to 0 by `durationMs`. Quadratic
 *  ease-out (`(1−t)²`) so the emphasis is strongest at the moment of landing and fades quickly —
 *  a reveal, not a throb. Pure; the app drives it per-rAF frame off a start timestamp. */
export function arrivalPulseIntensity(elapsedMs: number, durationMs: number = ARRIVAL_PULSE_MS): number {
  if (!(durationMs > 0)) return 0;
  const t = clamp01(elapsedMs / durationMs);
  const e = 1 - t;
  return e * e;
}

/** Emphasize a mark by the arrival-pulse `intensity` (0 = resting, 1 = peak): lerp the resting spec
 *  toward a brighter, heavier peak so every mark momentarily announces itself on arrival, then
 *  settles back as intensity decays. Post-modulation — composes with the reading-colour style. */
export function withArrivalPulse(spec: MarkerStyleSpec, intensity: number): MarkerStyleSpec {
  const k = clamp01(intensity);
  if (k === 0) return spec;
  const lerp = (from: number, to: number): number => from + (to - from) * k;
  return {
    ...spec,
    strokeWidth: lerp(spec.strokeWidth, spec.strokeWidth * 2),
    strokeOpacity: clamp01(lerp(spec.strokeOpacity, 1)),
    fillOpacity: clamp01(lerp(spec.fillOpacity, Math.max(spec.fillOpacity, 0.3))),
  };
}

export function readingMarkerStyle(colour: string, emphasis: Emphasis, state: MarkerDisplayState = {}): MarkerStyleSpec {
  const { opacityMul, strokeWidthMul } = emphasisModifiers(emphasis);
  if (state.highlighted === true) {
    // Per-note hover beats every regime: the pointed-at mark is momentarily the brightest thing.
    return { fill: colour, fillOpacity: clamp01(0.32 * opacityMul), stroke: colour, strokeOpacity: 1, strokeWidth: 3 * strokeWidthMul };
  }
  const outline = state.comparing === true && state.soloed !== true;
  return {
    fill: colour,
    fillOpacity: outline ? 0 : clamp01(0.18 * opacityMul),
    stroke: colour,
    strokeOpacity: clamp01(0.95 * opacityMul),
    strokeWidth: 2 * strokeWidthMul,
  };
}
