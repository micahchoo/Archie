// The imperative mount-surface CONTRACT (ADR-0002 / Q-2). A framework adapter drives these
// methods and subscribes to onSelect; reactivity lives in the adapter, NOT here (the spike
// module-1 inversion). Declared separately from index/mount to avoid a circular import.

import type { MarkerPin, W3CAnnotation } from "@render/core";
import type { NavigatorDot } from "./marker-dots.js";

/** A live selection target on the mounted surface (note logicalId or version id). */
export type SelectionId = string;

/** The v1 drawing tools (the rect + polygon shape vocab — Q-1). Geo-annotations reuse these on a Map
 *  surface (Box/Outline + geo-truth); there is NO point/pin tool (2026-06-18 grilling, Q4). */
export type DrawTool = "rectangle" | "polygon";

/** Per-marker draw style (maps to Annotorious DrawingStyle, and to SVG attributes in the read-only mount) — used
 *  to colour a marker by its Reading (ADR-0007). */
export interface MarkerStyle {
  fill?: string;
  fillOpacity?: number;
  stroke?: string;
  strokeOpacity?: number;
  strokeWidth?: number;
  /** A small plate at the mark's corner, the same as at the note's row in the host's list. Only the read-only mount
   *  draws it. */
  pin?: MarkerPin;
}

/** A canvas-wide coverage border (7e1f) — frames the WHOLE media (image/OSD only) when a single mark
 *  covers the object. Distinct from per-shape MarkerStyle: it is an overlay of its own over the OSD container. `onActivate` fires when the border is
 *  clicked (the centre stays unobstructed for normal pan/zoom). */
export interface FrameOverlay {
  colour: string;
  onActivate: () => void;
  /** The note that the frame stands for. The read-only mount rings the whole media while that note is selected. */
  note?: SelectionId;
}

/** What a host drives to SHOW notes on an image. Both mounts give it: the read-only one gives only this. */
export interface ReadSurface {
  /** Load (replace) the WADM annotations rendered on the surface — e.g. a canvas heads page. */
  setAnnotations(annotations: W3CAnnotation[]): void;
  /** Style markers per-annotation (by id) — e.g. colour each marker by its Reading (ADR-0007). Return
   *  undefined for the default style. Persistent: applies to current + future annotations. Pass undefined to reset. */
  setStyle(styleFor: ((annotationId: SelectionId) => MarkerStyle | undefined) | undefined): void;
  /** Zoom/pan so the target's region fills the viewport. Handles polygon→bbox (core selectorBBox). */
  fitBounds(id: SelectionId): void;
  /** Zoom/pan to an arbitrary REGION fragment that is NOT an annotation — a narrative Section's camera
   *  target (ADR-0005 `Section.start`). `xywh=...` fits the region; a temporal `t=...` no-ops here (a
   *  spatial canvas can't fit time — AV sections seek via the player instead). */
  fitRegion(fragment: string): void;
  /** What is on screen now, as the `xywh=...` that `fitRegion` takes: the part of the media inside the view.
   *  Null when that is all of it. */
  viewRegion(): string | null;
  /** One step nearer, or back, around the middle of the view: the − and + beside the zoom. */
  zoomIn(): void;
  zoomOut(): void;
  /** Programmatically select a target, or clear selection with null. */
  setSelected(id: SelectionId | null): void;
  /** Draw (or replace) a canvas-wide coverage border framing the WHOLE media. Its stroke is the hit
   *  target (the centre stays unobstructed). Clicking the border → `frame.onActivate()`. Pass null
   *  to clear; re-calling replaces the current frame. Image/OSD only (AV deferred — 7e1f). */
  setFrame(frame: FrameOverlay | null): void;
  /** Plot tiny note-position dots INSIDE the OSD navigator (Archie-c1d9) — where each note lives on the
   *  whole image, mapped image-space → navigator-element px (imageToNavigatorPixel) and appended as
   *  children of the navigator element so they inherit its position + auto-fade. No-op when the locator
   *  (navigator) is off. Pass an empty array to clear; re-calling reconciles to the new set. Decorative
   *  (aria-hidden) — the navigator is a spatial overview, not a keyboard surface. */
  setNavigatorDots(dots: NavigatorDot[]): void;
  /** ALL requested markers' on-screen rects (viewport px: element coords + the container's page offset,
   *  for position:fixed anchoring — ADR-0006) in ONE pass over the annotation list + ONE
   *  container-offset read — the per-frame input to the marginalia layout (worklist 2.1).
   *  Unresolvable ids map to null. Recompute via onViewportChange, throttled to rAF by the consumer. */
  markerScreenRects(ids: SelectionId[]): Record<string, { left: number; top: number; right: number; bottom: number } | null>;
  /** Subscribe to OSD pan/zoom (`update-viewport`) — fires each frame the viewport moves, so anything
   *  positioned from it can follow (donor: OpenSeadragonPopup.svelte:70-81). Returns an unsubscribe fn. */
  onViewportChange(cb: () => void): () => void;
  /** Current zoom / home zoom (Archie-93fd scale cue) — the SAME raw ratio @render/core's zoomBand bands, so 1
   *  means OSD's home zoom (fit-to-viewport), matching zoomBand's own baseline. Like the ratio fed to
   *  `zoomBand`, this can read NaN/Infinity on a degenerate first-paint race (before `getHomeZoom`
   *  resolves) — callers format it with `formatZoomRatio` (@render/core), which owns the degrade-to-"1×"
   *  policy, the same division of labour zoomBand already uses. Recompute via onViewportChange. */
  getZoomRatio(): number;
  /** Tear down the OSD viewer and everything drawn over it, and release listeners. */
  destroy(): void;
  /** Subscribe to user selection on the surface. Returns an unsubscribe fn. */
  onSelect(cb: (id: SelectionId | null) => void): () => void;
}

/** The drawing surface (Studio): it shows the notes, and the author draws and edits them on it. */
export interface MountSurface extends ReadSurface {
  /** Toggle drawing mode (off = pan/select). */
  setDrawingEnabled(enabled: boolean): void;
  /** Show the whole media again. */
  fitAll(): void;
  /** Whether the selected note's outline can be moved, as a whole or by a corner. A move comes out through `onUpdate`. Off until
   *  the host asks for it. */
  setOutlineEditable(on: boolean): void;
  /** Pick the active drawing tool (rect or polygon — the v1 vocab). */
  setDrawingTool(tool: DrawTool): void;
  /** Subscribe to a newly-drawn annotation (the create path). Returns unsubscribe. */
  onCreate(cb: (annotation: W3CAnnotation) => void): () => void;
  /** Put a place in the middle of what is on the screen, for a person who cannot draw it, with this tool or the one in the
   *  hand. It comes out through `onPlace`. False: there is no picture to put it on. */
  placeInMiddle(tool?: DrawTool): boolean;
  /** Subscribe to a place that was not drawn: it is where Archie put it, and the person wants to move it next. Enter on
   *  the picture asks for one, once somebody listens. */
  onPlace(cb: (annotation: W3CAnnotation) => void): () => void;
  /** Subscribe to an edited annotation (geometry change on canvas). Returns unsubscribe. */
  onUpdate(cb: (annotation: W3CAnnotation) => void): () => void;
  /** Subscribe to a deleted annotation (by id). Returns unsubscribe. */
  onDelete(cb: (id: SelectionId) => void): () => void;
}
