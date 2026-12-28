// createMount — the OSD + Annotorious wiring (spike-0001 module 1; ADR-0002 / Q-2).
//
// Delaminated from anvil viewer.ts:80-210 (the createViewer factory). The behavioral change
// vs anvil: selection reactivity is INVERTED out of Svelte $effect/$state into the imperative
// MountSurface (setSelected) + an onSelect callback the adapter owns. fitBounds dispatch goes
// through the pure applyFitBounds oracle (handles polygon→bbox, which OSD goToTarget can't).
//
// NOTE (presentation): the consuming app imports the Annotorious CSS (app-bundle concern):
//   import '@annotorious/openseadragon/annotorious-openseadragon.css';
//   import '@annotorious/plugin-tools/annotorious-plugin-tools.css';
// They are intentionally NOT imported here so @render/mount stays a pure-TS, node-importable lib.

import OpenSeadragon from "openseadragon";
import { createOSDAnnotator, W3CImageFormat, UserSelectAction, type DrawingMode } from "@annotorious/openseadragon";
import type { ImageAnnotation, W3CImageAnnotation, DrawingStyle, DrawingStyleExpression } from "@annotorious/openseadragon";
import { mountPlugin } from "@annotorious/plugin-tools";
import { resolveTileSource, isDegenerateSelectorValue, selectorBBox, regionPixelRect, zoomBand } from "@render/core";
import { dispatchFitBounds, applyFitBounds, openedContentSize, clampViewportToRegion, type ContentSize, type FitOptions, type ViewportLike, type ClampViewportLike } from "./fitbounds.js";
import { openOsdViewer, type NativeFetch } from "./osd-open.js";
import { createFrameOverlay } from "./frame-overlay.js";
import { createSelectionHalo } from "./selection-halo.js";
import type { OverlayViewerLike } from "./overlay-core.js";
import { applyCanvasA11y, type A11yViewerLike } from "./canvas-a11y.js";
import { GestureGuard } from "./gesture-guard.js";
import { imageToNavigatorPixel, type NavigatorDot } from "./marker-dots.js";
import type { W3CSelector, TileSourceDescriptor, AnnotationLike } from "@render/core";
import type { MountSurface, SelectionId, FrameOverlay, MarkerStyle } from "./surface.js";

export interface MountOptions {
  /** Image URL or IIIF source to LOAD into the viewer (classified by resolveTileSource — ADR-0004). */
  source: string;
  /**
   * A structured tile-source descriptor (geo-annotation extension; DESIGN.md). When present (an xyz map)
   * it CLASSIFIES the surface — OSD mounts a bounded slippy-map pixel raster instead of the `source` string
   * (which a `{z}/{x}/{y}` template could not classify; DESIGN.md R1). Annotations still target `canvasId`.
   */
  tileSource?: TileSourceDescriptor;
  /**
   * The canvas IRI annotations TARGET (the W3C adapter's source identity). Distinct from the
   * image `source` — annotations reference the Canvas, OSD loads the image. Defaults to `source`.
   */
  canvasId?: string;
  /** Worklist 1.1: show the locator mini-map (OSD navigator, bottom-right, auto-fading) — the
   *  viewport-within-image answer to "where am I at 8×?". Off by default (opt-in per surface). */
  locator?: boolean;
  /** Desktop-only (Tauri) native-fetch escape hatch — see NativeFetch. When present, a remote image is
   *  pulled to a same-origin `blob:` URL and a IIIF info.json is fetched + parsed natively, so a
   *  CORS-restricted / redirecting host still opens. Absent on web → the plain webview loader, unchanged. */
  nativeFetch?: NativeFetch;
}

/**
 * The degenerate-guard's selector-value extractor. INTENTIONALLY DISTINCT from core's `selectorOf`
 * — they are NOT interchangeable and this is not a dedup candidate:
 *   - `selectorValue` returns the raw `value` STRING for ANY single selector regardless of `type`
 *     (the guard only asks "is this geometry empty/NaN?", which is type-agnostic).
 *   - `selectorOf` returns a typed `{type,value}` OBJECT only for Fragment/Svg, and dereferences
 *     ARRAY selectors via `[0]`.
 * Swapping in `selectorOf` would change the guard: array-shaped selectors (→ undefined here, but a
 * resolved value there) and non-Fragment/Svg single selectors (→ their string here, null there)
 * would feed `isDegenerateSelectorValue` differently. Characterized in mount-guard.test.ts.
 */
export function selectorValue(a: unknown): string | undefined {
  const v = (a as { target?: { selector?: { value?: unknown } } })?.target?.selector?.value;
  return typeof v === "string" ? v : undefined;
}

/** Image-space bbox of a raw selector value; markup means an SVG selector, anything else a fragment. */
const bboxOfValue = (v: string | undefined) =>
  v ? selectorBBox({ type: v.includes("<") ? "SvgSelector" : "FragmentSelector", value: v } as W3CSelector) : null;

/**
 * Mount an OSD deep-zoom surface with an Annotorious annotator over `container`. Resolves once
 * the image has opened. Returns the imperative MountSurface (fitBounds/setSelected/destroy/onSelect).
 */
export async function createMount(container: HTMLElement, opts: MountOptions): Promise<MountSurface> {
  // A structured tileSource descriptor (a map) classifies the surface; else the source string (ADR-0004).
  const ts = resolveTileSource(opts.tileSource ?? opts.source);
  // Annotation target identity: the canvas IRI if given, else the loaded image url (a map MUST set canvasId
  // — its tile template is not a canvas IRI; DESIGN.md canvas-identity note — so fall back to the source).
  // A dzi pyramid has no single image url either (its bytes are tiles), so it also falls back to the source.
  const sourceIRI = opts.canvasId ?? (
    ts.kind === "image" ? ts.url
    : ts.kind === "xyz" || ts.kind === "dzi" ? opts.source
    : ts.infoUrl);

  // The ONE shared OSD construction + open-await (osd-open.ts): tile-source resolution (native-fetch
  // on desktop), the options policy (WebGL drawer here — the read path forces "canvas"), canvas a11y
  // naming, and the open/open-failed await with its failure cleanup. `ownedBlobUrl` is any blob: URL
  // minted for a remote image, revoked on destroy. Web/tests: webview path.
  const { viewer, ownedBlobUrl } = await openOsdViewer(container, ts, {
    ...(opts.nativeFetch ? { nativeFetch: opts.nativeFetch } : {}),
    ...(opts.locator ? { locator: opts.locator } : {}),
  });

  // Bounded Map extent (ADR-0015, Option A): the tile source is the whole world; constrain the VIEWPORT to
  // the authored region so the reader opens framed and can't pan/zoom out past `bounds`. World pixels are
  // bounds-independent, so annotation pixel selectors never move when the extent changes. The tile-URL math
  // stays the verified whole-world path (R8-free). [browser-verify-owed: OSD pan/zoom runtime behavior.]
  // The bounded extent in VIEWPORT coords, shared with the surface's fitBounds so a note-fit lands
  // clamped-in-region in one motion (null = unbounded image/world map → plain fit). [SNAG fix: the
  // separate animation-finish clamp used to yank the camera OFF a just-fit note.]
  let mapRegion: { x: number; y: number; w: number; h: number } | null = null;
  if (ts.kind === "xyz" && ts.bounds) {
    const r = regionPixelRect(ts); // region rectangle in WORLD image pixels
    const region = viewer.viewport.imageToViewportRectangle(new OpenSeadragon.Rect(r.x, r.y, r.w, r.h));
    mapRegion = { x: region.x, y: region.y, w: region.width, h: region.height };
    // A const copy of the Box form — the closure below must capture a narrowed value (a captured
    // `let` loses narrowing), and clampViewportToRegion speaks Box (w/h), not the OSD Rect.
    const regionBox = mapRegion;
    viewer.viewport.fitBounds(region, true); // open framed on the region
    const minZoom = viewer.viewport.getZoom(true); // the region-fit zoom = the floor for zooming out
    // Soft constraint: once a gesture settles, floor the zoom and nudge the centre back so the view stays
    // within the region (the ONE clamp — clampViewportToRegion, fitbounds.ts). Each branch acts only
    // when out of bounds, so the clamp converges (no event loop).
    viewer.addHandler("animation-finish", () =>
      clampViewportToRegion(viewer.viewport as unknown as ClampViewportLike, regionBox, minZoom),
    );
  }

  // Current zoom / home zoom — the ONE place this ratio is computed, shared by the zoom-band stamp
  // below and getZoomRatio (Archie-93fd scale cue) so the two never drift apart.
  const zoomRatio = () => viewer.viewport.getZoom(true) / viewer.viewport.getHomeZoom();

  // Worklist 1.1 (scale-aware marks): stamp the coarse zoom band on the container so CSS can
  // weight markers by distance (far = fit-width presence, near = recede while inside a mark).
  // Screen-space channels only (opacity / drop-shadow) — stroke-width is inline-set per shape by
  // the style expression and lives in scaled coordinates, so CSS must not fight it.
  const updateZoomBand = () => {
    const band = zoomBand(zoomRatio());
    if (container.dataset.archieZoom !== band) container.dataset.archieZoom = band;
  };
  viewer.addHandler("zoom", updateZoomBand);
  updateZoomBand();

  // Quick path to fit (zoom level 0): five consecutive zoom-OUT wheel notches snap the viewport home.
  // OSD's canvas-scroll `scroll` is the wheel delta (positive = zoom in, negative = zoom out; it normalizes
  // rapid devices via minScrollDeltaTime, so one event ≈ one notch). A zoom-IN notch breaks the streak, so
  // it only fires on a deliberate run of scroll-outs. For a bounded map, "home" is the authored region.
  let outNotches = 0;
  viewer.addHandler("canvas-scroll", (e: { scroll?: number }) => {
    if ((e.scroll ?? 0) >= 0) { outNotches = 0; return; } // zoom-in (or a no-op) resets the streak
    if (++outNotches < 5) return;
    outNotches = 0;
    if (mapRegion) viewer.viewport.fitBounds(new OpenSeadragon.Rect(mapRegion.x, mapRegion.y, mapRegion.w, mapRegion.h), false);
    else viewer.viewport.goHome(false);
  });

  const annotator = createOSDAnnotator<ImageAnnotation, W3CImageAnnotation>(viewer, {
    adapter: W3CImageFormat(sourceIRI),
    drawingEnabled: false,
    // SELECT (not EDIT): clicking fires selectionChanged for the sidebar sync without entering
    // shape-edit mode (anvil viewer.ts:108-111).
    userSelectAction: UserSelectAction.SELECT,
  });

  mountPlugin(annotator);

  // Reactivity inverted into explicit listener sets (the spike module-1 change). Each lifecycle
  // event the editor needs (select / create / update / delete) flows OUT through a callback set.
  const selectL = new Set<(id: SelectionId | null) => void>();
  const createL = new Set<(a: W3CImageAnnotation) => void>();
  const updateL = new Set<(a: W3CImageAnnotation) => void>();
  const deleteL = new Set<(id: SelectionId) => void>();

  // Degenerate-gesture guard (worklist 0.2) — REPLACES the anvil state.store monkey-patch. The
  // decision logic lives in the pure, tested GestureGuard; this block only actuates it through the
  // PUBLIC API (removeAnnotation / updateAnnotation), so no undocumented internals are touched.
  // Net contract is unchanged: listeners (and therefore the append-only log) never see a
  // degenerate gesture; the log stays the one writer of annotation state.
  const guard = new GestureGuard();

  // The host selected a note that has no mark here (a note on the whole image). The annotator then drops the
  // mark it had, and reports an empty selection a moment later. That report is about the old mark; passed on,
  // it would close the note that the host has just opened.
  let selectedHasNoMark = false;
  // The annotator also selects the shape that the author has just drawn, under an id of its own, and reports it
  // late. The host has opened the note it made from that shape by then; passed on, the report would close it.
  let drawnId: string | undefined;
  // The annotator also forgets its selection when the host replaces the set of notes, and reports that late. A note
  // that is in the new set too is still open. Do not select it again here: the annotator then reports an update,
  // Studio writes it and replaces the set, and that does not end.
  let droppedByReplace = false;
  // Then the note is open here, and the annotator has nothing to clear: it does not report a click on empty image.
  let openUnreported = false;
  annotator.on("selectionChanged", (selected: W3CImageAnnotation[]) => {
    const id = (selected[0] as { id?: string } | undefined)?.id ?? null;
    const dropped = droppedByReplace;
    droppedByReplace = false;
    // Late again: this is not what is selected now, so the host has selected another note, or one with no mark.
    if (id !== (annotator.getSelected()[0]?.id ?? null)) return;
    openUnreported = id === null && dropped;
    if (id === null ? selectedHasNoMark || dropped : id === drawnId) return;
    selectedHasNoMark = false;
    selectedHaloId = id;
    paintHalo(id); // Archie-52a0 — the ring follows the USER's selection, not just setSelected's
    for (const l of selectL) l(id);
  });
  // The annotator selects at the release, before this event.
  viewer.addHandler("canvas-click", (e) => {
    if (!e.quick || !openUnreported || annotator.getSelected().length > 0) return;
    openUnreported = false;
    selectedHaloId = null;
    paintHalo(null);
    for (const l of selectL) l(null);
  });
  annotator.on("createAnnotation", (a: W3CImageAnnotation) => {
    const id = (a as { id?: string }).id;
    const decision = guard.onCreate(id, isDegenerateSelectorValue(selectorValue(a)));
    if (decision === "remove") {
      console.warn("[@render/mount] removed degenerate draw (empty/NaN geometry)", a);
      if (id !== undefined) annotator.removeAnnotation(id);
      return;
    }
    drawnId = id;
    for (const l of createL) l(a);
  });
  annotator.on("updateAnnotation", (a: W3CImageAnnotation, previous: W3CImageAnnotation) => {
    const id = (a as { id?: string }).id;
    const decision = guard.onUpdate(id, isDegenerateSelectorValue(selectorValue(a)));
    if (decision === "revert") {
      console.warn("[@render/mount] reverted degenerate geometry edit (restored previous shape)", a);
      if (id !== undefined) annotator.updateAnnotation(previous);
      return;
    }
    if (decision === "swallow") return; // the echo of our own restore — listeners already hold this state
    // A drag on the SELECTED mark moves the geometry the ring is anchored to; repaint or it
    // detaches and sits over the shape's old position.
    if (id !== undefined && id === selectedHaloId) paintHalo(id);
    for (const l of updateL) l(a);
  });
  annotator.on("deleteAnnotation", (a: W3CImageAnnotation) => {
    const id = (a as { id?: string }).id;
    if (guard.onDelete(id) === "swallow") return; // the echo of our own degenerate-draw removal
    if (id !== undefined) for (const l of deleteL) l(id);
  });

  const subscribe = <T>(set: Set<T>, cb: T): (() => void) => {
    set.add(cb);
    return () => {
      set.delete(cb);
    };
  };

  // V90 (Archie-3d55) — name the OSD canvas, drop Annotorious's decorative layers out of the tab
  // order. Applied after the annotator exists (its layer is only in the DOM by then), and again on
  // `open`, because Annotorious rebuilds its layer when the image changes.
  applyCanvasA11y(viewer as unknown as A11yViewerLike);
  viewer.addHandler("open", () => applyCanvasA11y(viewer as unknown as A11yViewerLike));

  // OverlayViewerLike is the ONE duck-typed capability every overlay layer shares (overlay-core.ts);
  // OSD's real Viewer satisfies it at runtime (addOverlay takes {element, location}) but its own types
  // are narrower/wider than the duck type in ways TS can't verify structurally — asserted once here,
  // at the wiring point.
  const frameOverlay = createFrameOverlay(viewer as unknown as OverlayViewerLike);

  // Selection halo (Archie-52a0) — the ring that says WHICH mark is open. A third overlay layer
  // because neither renderer's style channel can express two strokes (selection-halo.ts's header).
  // `styleFor` is retained here solely so the halo can read the selected mark's own colour and pick
  // a contrasting ink; without it the halo still draws, just with the neutral white default.
  const halo = createSelectionHalo(viewer as unknown as OverlayViewerLike);
  let styleForFn: ((id: SelectionId) => MarkerStyle | undefined) | undefined;
  let selectedHaloId: SelectionId | null = null;
  const paintHalo = (id: SelectionId | null): void => {
    if (id === null) { halo.hide(); return; }
    const anns = annotator.getAnnotations() as unknown as AnnotationLike[];
    // A whole-object note has no region geometry — showFor clears and returns false, leaving the
    // object FRAME as that note's indicator (frame-overlay.ts). Correct, not a miss.
    halo.showFor(anns, id, styleForFn?.(id)?.stroke);
  };

  // Navigator note-dots (Archie-c1d9) — tiny dots INSIDE the OSD navigator marking where each note
  // lives on the whole image. Appended as CHILDREN of the navigator element so they inherit its
  // position AND its auto-fade (a sibling fixed layer would float on over a faded navigator). The
  // navigator shows the whole image aspect-fit, so a note's image-space centre maps via the pure
  // imageToNavigatorPixel letterbox fit; positions are static in navigator space (recomputed on
  // resize / annotation change, not per pan frame). Colour = the note's Reading hue.
  let navDots: NavigatorDot[] = [];
  const navDotEls = new Map<string, HTMLElement>();
  const navigatorEl = (): HTMLElement | undefined =>
    (viewer as unknown as { navigator?: { element?: HTMLElement } }).navigator?.element ?? undefined;
  const renderNavDots = (): void => {
    const navEl = navigatorEl();
    if (!navEl) return; // locator off — nothing to plot into
    const item = viewer.world.getItemAt(0);
    const size = item?.getContentSize?.();
    const navW = navEl.clientWidth, navH = navEl.clientHeight;
    // Reconcile: drop dot els no longer in the set.
    for (const [id, el] of navDotEls) {
      if (!navDots.some((d) => d.id === id)) { el.remove(); navDotEls.delete(id); }
    }
    if (!size) return; // image not painted yet — re-render fires again on open/resize
    const anns = annotator.getAnnotations() as Array<{ id?: string; target?: { selector?: { value?: string } } }>;
    for (const d of navDots) {
      const box = bboxOfValue(anns.find((a) => a.id === d.id)?.target?.selector?.value);
      const px = box
        ? imageToNavigatorPixel({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, { w: size.x, h: size.y }, { w: navW, h: navH })
        : null;
      let el = navDotEls.get(d.id);
      if (!px) { if (el) { el.remove(); navDotEls.delete(d.id); } continue; } // whole-object/bare-IRI note → no dot
      if (!el) {
        el = document.createElement("div");
        el.className = "archie-nav-dot";
        el.setAttribute("aria-hidden", "true");
        // Inline-styled (the mount is a CSS-free lib, and these live in OSD's navigator DOM where the
        // app's stylesheet can't reach): a tiny centred dot with a hairline ring for contrast on any tile.
        Object.assign(el.style, {
          position: "absolute",
          pointerEvents: "none",
          width: "6px",
          height: "6px",
          borderRadius: "50%",
          transform: "translate(-50%, -50%)",
          boxShadow: "0 0 0 1px rgba(0,0,0,0.55)",
          zIndex: "20",
        } as Partial<CSSStyleDeclaration>);
        navEl.appendChild(el);
        navDotEls.set(d.id, el);
      }
      el.style.left = `${px.x}px`;
      el.style.top = `${px.y}px`;
      el.style.background = d.colour;
    }
  };
  // The navigator re-lays-out on viewer resize; note dots are otherwise static (whole-image map).
  viewer.addHandler("resize", renderNavDots);

  // Rect math for markerScreenRects: selector bbox in image px → viewer-element coords +
  // the container's page offset, so a position:fixed anchor works regardless of layout (ADR-0006).
  const rectFromSelectorValue = (
    v: string | undefined,
    o: { left: number; top: number },
  ): { left: number; top: number; right: number; bottom: number } | null => {
    const box = bboxOfValue(v);
    if (!box) return null;
    const tl = viewer.viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(box.x, box.y));
    const br = viewer.viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(box.x + box.w, box.y + box.h));
    return { left: tl.x + o.left, top: tl.y + o.top, right: br.x + o.left, bottom: br.y + o.top };
  };

  let disposed = false;
  // A bounded map keeps the view inside its region; an image keeps it inside the image itself.
  const fitArgs = (): [FitOptions, ContentSize | undefined] =>
    mapRegion ? [{ region: mapRegion, margin: 0 }, undefined] : [{}, openedContentSize(viewer)];

  return {
    setAnnotations(annotations) {
      // Replace the in-store set (anvil viewer pattern: setAnnotations(_, true)). New sessions can't
      // hold degenerates (the log boundary rejects them — core session), but a LEGACY persisted log
      // might: filter those out LOUDLY so the SVG layer never renders NaN geometry. The note still
      // shows in the host's list (it reads the log) — visible divergence beats a silent one.
      const ok = (annotations as Array<{ id?: string }>).filter((a) => {
        if (!isDegenerateSelectorValue(selectorValue(a))) return true;
        console.warn(`[@render/mount] legacy log record ${String(a.id)} has degenerate geometry — marker not rendered`, a);
        return false;
      });
      // The MountSurface contract takes W3CAnnotation[]; the OSD annotator's external model is
      // W3CImageAnnotation. setAnnotations accepts Partial<E>[] (replace mode) — a WADM record that
      // omits optional fields is still a valid partial. Narrow to that instead of erasing the type.
      const wasSelected = annotator.getSelected().length > 0;
      annotator.setAnnotations(ok as Partial<W3CImageAnnotation>[], true);
      droppedByReplace = wasSelected && annotator.getSelected().length === 0
        && selectedHaloId !== null && annotator.getAnnotationById(selectedHaloId) !== undefined;
      renderNavDots(); // note positions may have moved — reconcile the navigator dots
      // The ring is anchored to a geometry that may have just been replaced or removed. Repaint
      // against the NEW list rather than leaving a halo floating over a mark that no longer exists.
      paintHalo(selectedHaloId);
    },
    setStyle(styleFor) {
      // Wire a per-annotation style to Annotorious's DrawingStyleExpression<ImageAnnotation>: it
      // passes the parsed internal annotation; we key by its id and let the adapter map id → Reading
      // colour (ADR-0007). The expression's typed shape — (ann, state?) => DrawingStyle | undefined.
      const expr: DrawingStyleExpression<ImageAnnotation> | undefined = styleFor
        ? (ann: ImageAnnotation) => styleFor(String(ann.id ?? "")) as DrawingStyle | undefined
        : undefined;
      // MarkerStyle is structurally a DrawingStyle but with plain `string` fill/stroke (vs the
      // Color template-literal); the single narrowing cast above is the only boundary type assertion.
      annotator.setStyle(expr);
      // Retained for the halo's contrast choice (Archie-52a0): the reading colour it must not
      // spend. Repaint so a reading recolour is reflected in the ring's inner line immediately.
      styleForFn = styleFor;
      paintHalo(selectedHaloId);
    },
    fitBounds(id: SelectionId) {
      const anns = annotator.getAnnotations() as W3CImageAnnotation[];
      // ONE dispatch for both paths (the oracle gate.test.ts pins). On a bounded map the `region`
      // option folds the region clamp INTO the fit — edge-to-edge (margin:0, matching the retired
      // fitBoxOnMap) so the note lands clamped-in-region in one motion and the animation-finish
      // clamp finds nothing to correct (no second pan that shoves the note off centre).
      dispatchFitBounds(viewer.viewport as unknown as ViewportLike, anns, id, ...fitArgs());
    },
    fitRegion(fragment: string) {
      // Fit an arbitrary region fragment (a Section's camera target — NOT an annotation). Same oracle
      // as fitBounds, but the selector is built from the fragment directly. `t=...` → fitBoundsRect null → no-op.
      const selector = { type: "FragmentSelector", value: fragment } as W3CSelector;
      applyFitBounds(viewer.viewport as unknown as ViewportLike, selector, ...fitArgs());
    },
    setSelected(id: SelectionId | null) {
      openUnreported = false;
      selectedHasNoMark = id !== null && !annotator.getAnnotationById(id);
      if (id === null || selectedHasNoMark) annotator.cancelSelected();
      else annotator.setSelected(id);
      // Painted HERE as well as in selectionChanged, deliberately: a programmatic selection is not
      // guaranteed to echo back through the annotator's event, and paintHalo is idempotent (show
      // replaces, hide is a no-op when there is nothing to remove).
      selectedHaloId = id;
      paintHalo(id);
    },
    setFrame(frame: FrameOverlay | null) {
      if (frame === null) frameOverlay.clear();
      else frameOverlay.draw(frame);
    },
    setNavigatorDots(dots: NavigatorDot[]) {
      navDots = dots;
      renderNavDots();
    },
    setDrawingEnabled(enabled: boolean) {
      annotator.setDrawingEnabled(enabled);
    },
    setDrawingTool(tool) {
      annotator.setDrawingTool(tool);
      // Annotorious defaults a mouse to "click" (corner, then corner), where dragging a box pans the
      // image instead. An outline keeps the default for the device: undefined restores it.
      annotator.setDrawingMode((tool === "rectangle" ? "drag" : undefined) as DrawingMode);
    },
    markerScreenRects(ids) {
      // Cut A (worklist 2.1): the marginalia layout's per-frame input — ONE offset read + ONE pass
      // over the PUBLIC annotation list (NOT Annotorious internals — that store lookup proved fragile)
      // for ALL requested markers. Unresolvable ids stay null.
      const out: Record<string, { left: number; top: number; right: number; bottom: number } | null> = {};
      for (const id of ids) out[id] = null;
      if (ids.length === 0) return out;
      try {
        const o = viewer.element.getBoundingClientRect();
        const want = new Set<string>(ids);
        const anns = annotator.getAnnotations() as Array<{ id?: string; target?: { selector?: { value?: string } } }>;
        for (const a of anns) {
          if (a.id === undefined || !want.has(a.id)) continue;
          out[a.id] = rectFromSelectorValue(a.target?.selector?.value, o);
        }
      } catch { /* leave the nulls: an unresolvable marker degrades to null */ }
      return out;
    },
    onViewportChange(cb) {
      viewer.addHandler("update-viewport", cb);
      return () => viewer.removeHandler("update-viewport", cb);
    },
    getZoomRatio() {
      return zoomRatio();
    },
    destroy() {
      if (disposed) return;
      disposed = true;
      if (ownedBlobUrl) URL.revokeObjectURL(ownedBlobUrl); // release the native-fetched remote image
      frameOverlay.clear();
      halo.hide();
      for (const el of navDotEls.values()) el.remove();
      navDotEls.clear();
      selectL.clear();
      createL.clear();
      updateL.clear();
      deleteL.clear();
      annotator.destroy();
      viewer.destroy();
    },
    onSelect: (cb) => subscribe(selectL, cb),
    onCreate: (cb) => subscribe(createL, cb as (a: W3CImageAnnotation) => void),
    onUpdate: (cb) => subscribe(updateL, cb as (a: W3CImageAnnotation) => void),
    onDelete: (cb) => subscribe(deleteL, cb),
  };
}
