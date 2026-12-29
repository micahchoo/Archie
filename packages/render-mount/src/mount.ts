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
import { resolveTileSource, isDegenerateSelectorValue, selectorOf } from "@render/core";
import { openedContentSize } from "./fitbounds.js";
import { createView } from "./view.js";
import { followSmall, watchPicture, type SmallPicture } from "./picture.js";
import { openOsdViewer, releaseSources, type NativeFetch } from "./osd-open.js";
import { createFrameOverlay } from "./frame-overlay.js";
import { createSelectionHalo } from "./selection-halo.js";
import { overlayBBox, type OverlayViewerLike } from "./overlay-core.js";
import { applyCanvasA11y, nameCanvas, type A11yViewerLike } from "./canvas-a11y.js";
import { GestureGuard } from "./gesture-guard.js";
import { createNavigatorDots } from "./navigator-dots.js";
import { clipShape, middlePlace, forEngine, inPixels, isFlat, overlayShapeFor, valueOfShape, type OverlayShape } from "./overlay-shape.js";
import { createDrawingGestures } from "./drawing-gestures.js";
import { shapeContains } from "./read-overlay.js";
import { createOutlineHandles } from "./outline-handles.js";
import type { TileSourceDescriptor, AnnotationLike } from "@render/core";
import type { DrawTool, MountSurface, SelectionId, FrameOverlay, MarkerStyle } from "./surface.js";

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
  /** Called when the first part of the picture is here (true), or when no part of it could load (false). */
  onPicture?: (arrived: boolean) => void;
  /** A small copy of the picture, shown in its place until it is drawn (as in the read-only mount). The mount then
   *  resolves at once: draw nothing, and show no mark, before `onSize`. Not for a map. */
  small?: SmallPicture;
  /** The small copy can be seen (true), or was taken away (false): then draw the notes and move the camera again. */
  onSmall?: (here: boolean) => void;
  /** With `small`: the picture has told its size, so a place on the canvas is a place on the picture from now on. */
  onSize?: () => void;
  /** With `small`: the picture could not be opened after the mount had resolved. */
  onLost?: () => void;
  /** The note whose number the host shows at this place, in client pixels. With a tool in the hand the numbers take no
   *  press themselves, so that a drag can begin on one. */
  numberAt?: (x: number, y: number) => SelectionId | null;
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

/** A note that is opened takes a third of the view, so that the author sees what is round it: to correct an outline is to
 *  compare it with that. A visitor's view goes closer (FIT_MARGIN). */
const NOTE_MARGIN = 2;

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
  // naming, and the open/open-failed await with its failure cleanup. `sources` can hold a blob: URL
  // minted for a remote image, revoked on destroy. Web/tests: webview path.
  const { viewer, sources } = await openOsdViewer(container, ts, {
    ...(opts.nativeFetch ? { nativeFetch: opts.nativeFetch } : {}),
    ...(opts.locator ? { locator: opts.locator } : {}),
    ...(opts.small ? { small: opts.small } : {}),
  });

  const { onPicture: tellPicture = () => {}, onSmall = () => {}, onSize = () => {}, onLost = () => {} } = opts;
  if (opts.small) followSmall(viewer, sources, { onPicture: tellPicture, onSmall, drawing: { onSize, onLost } });
  else watchPicture(viewer, tellPicture);
  const view = createView(viewer, container, ts, NOTE_MARGIN);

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
  const placeL = new Set<(a: W3CImageAnnotation) => void>();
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
  // Studio writes it and replaces the set, and that does not end. This is a count, not a flag: on a slow computer the
  // reports about the drawn shape and about the note made from it wait together, and each is an empty one.
  let emptiedByReplace = 0;
  // Then the note is open here, and the annotator has nothing to clear: it does not report a click on empty image.
  let openUnreported = false;
  annotator.on("selectionChanged", (selected: W3CImageAnnotation[]) => {
    const id = (selected[0] as { id?: string } | undefined)?.id ?? null;
    const byReplace = id === null && emptiedByReplace > 0;
    if (byReplace) emptiedByReplace--;
    const dropped = byReplace && selectedHaloId !== null && annotator.getAnnotationById(selectedHaloId) !== undefined;
    // Late again: this is not what is selected now, so the host has selected another note, or one with no mark.
    if (id !== (annotator.getSelected()[0]?.id ?? null)) return;
    openUnreported = dropped;
    // With a tool in the hand nobody chooses through the annotator: a press is ours (markAt). What it reports then is the
    // shape that was just drawn, or that it let go of the note which the host opened.
    if (drawing) return;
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
  annotator.on("createAnnotation", (drawnAs: W3CImageAnnotation) => {
    // An outline that ends on its first corner leaves the engine's tool sure that the next press ends one too
    // (`isClosable` in its RubberbandPolygon stays true), and that one has no corners. This gives it a new tool.
    if (tool === "polygon") annotator.cancelDrawing();
    const a = onPicture(drawnAs);
    const id = (a as { id?: string } | null)?.id ?? (drawnAs as { id?: string }).id;
    const decision = guard.onCreate(id, a === null || isDegenerateSelectorValue(selectorValue(a)));
    if (decision === "remove" || a === null) {
      console.warn("[@render/mount] removed degenerate draw (empty/NaN geometry)", drawnAs);
      if (id !== undefined) annotator.removeAnnotation(id);
      return;
    }
    drawnId = id;
    for (const l of createL) l(a);
  });
  /** The targets, as stored, of the notes whose shape the engine has in another form (`forEngine`). */
  const foreign = new Map<string, W3CImageAnnotation["target"]>();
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
    // The shape of such a note cannot be edited here, so it stays in the words of the program that wrote it.
    const target = id === undefined ? undefined : foreign.get(id);
    for (const l of updateL) l(target ? { ...a, target } : a);
  });
  annotator.on("deleteAnnotation", (a: W3CImageAnnotation) => {
    const id = (a as { id?: string }).id;
    if (guard.onDelete(id) === "swallow") return; // the echo of our own degenerate-draw removal
    if (id !== undefined) for (const l of deleteL) l(id);
  });

  const shapeOf = (a: unknown) => { const selector = selectorOf(a as AnnotationLike); return selector && overlayShapeFor(selector); };
  /** The mark at a place on the screen. The smallest one wins, as without a tool. */
  function markAt(clientX: number, clientY: number): SelectionId | null {
    const box = viewer.element.getBoundingClientRect();
    const at = viewer.viewport.viewerElementToImageCoordinates(new OpenSeadragon.Point(clientX - box.left, clientY - box.top));
    let hit: { id: SelectionId; area: number } | null = null;
    for (const a of annotations()) {
      const shape = shapeOf(a);
      if (!shape || !a.id || !shapeContains(shape, at, 0)) continue;
      const { w, h } = overlayBBox(shape);
      if (!hit || w * h < hit.area) hit = { id: a.id, area: w * h };
    }
    return hit?.id ?? null;
  }

  /** What was drawn, without what is beside the picture. Null: all of it is. */
  function onPicture(a: W3CImageAnnotation): W3CImageAnnotation | null {
    const selector = selectorOf(a as unknown as AnnotationLike), shape = selector && overlayShapeFor(selector);
    if (!shape) return a;
    const clipped = clipShape(shape, openedContentSize(viewer)), value = valueOfShape(clipped);
    if (value === valueOfShape(shape)) return a;
    if (isFlat(clipped)) return null;
    const target = a.target as unknown as { selector: unknown };
    const own = Array.isArray(target.selector) ? target.selector[0] : target.selector;
    return { ...a, target: { ...target, selector: { ...(own as object), value } } } as unknown as W3CImageAnnotation;
  }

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
  // The corners of the open note's outline can be moved and so can all of it (outline-handles.ts).
  let editable = false, drawing = false, tool: DrawTool = "rectangle";
  /** A note on this place, of which the engine knows nothing. */
  const madeOf = (shape: OverlayShape): W3CImageAnnotation => {
    const value = valueOfShape(shape);
    const selector = shape.kind === "rect" ? { type: "FragmentSelector" as const, conformsTo: "http://www.w3.org/TR/media-frags/" as const, value } : { type: "SvgSelector" as const, value };
    return { "@context": "http://www.w3.org/ns/anno.jsonld", id: `drawn-${Date.now()}`, type: "Annotation", body: [], target: { source: sourceIRI, selector } };
  };
  function placeInMiddle(how: DrawTool = tool): boolean {
    const seen = viewer.viewport.viewportToImageRectangle(viewer.viewport.getBounds(true)), size = openedContentSize(viewer);
    const place = middlePlace(how, { x: seen.x, y: seen.y, w: seen.width, h: seen.height }, size);
    if (place) for (const l of placeL) l(madeOf(place));
    return place !== null && placeL.size > 0;
  }
  const gestures = createDrawingGestures(viewer, {
    cancelDrawing: () => annotator.cancelDrawing(),
    box: (from, to) => {
      const drawn: OverlayShape = { kind: "rect", box: { x: Math.min(from.x, to.x), y: Math.min(from.y, to.y), w: Math.abs(to.x - from.x), h: Math.abs(to.y - from.y) } };
      const shape = clipShape(drawn, openedContentSize(viewer));
      if (isFlat(shape)) return; // all of it is beside the picture
      const made = madeOf(shape);
      for (const l of createL) l(made);
    },
    place: () => void placeInMiddle(),
    press: (x, y) => { const id = opts.numberAt?.(x, y) ?? markAt(x, y); if (id !== null) for (const l of selectL) l(id); return id !== null; },
  });
  const handles = createOutlineHandles({
    element: viewer.canvas as HTMLElement,
    toScreen: (x, y) => viewer.viewport.imageToViewerElementCoordinates(new OpenSeadragon.Point(x, y)),
    toImage: (x, y) => viewer.viewport.viewerElementToImageCoordinates(new OpenSeadragon.Point(x, y)),
    size: () => openedContentSize(viewer),
    onChange: view.onChange,
  }, {
    move: (id, shape) => halo.show(shape, styleForFn?.(id)?.stroke),
    change: (a) => { for (const l of updateL) l(a as W3CImageAnnotation); },
  });
  /** The ring round the open note, and the handles on its corners. */
  const paintHalo = (id: SelectionId | null): void => {
    // Not with a tool in the hand: the next box often begins at a corner of the last one, and would change that one.
    handles.show(editable && !drawing && id !== null && !foreign.has(id) ? annotations().find((a) => a.id === id) ?? null : null);
    if (id === null) { halo.hide(); return; }
    // A whole-object note has no region geometry — showFor clears and returns false, leaving the
    // object FRAME as that note's indicator (frame-overlay.ts). Correct, not a miss.
    halo.showFor(annotations(), id, styleForFn?.(id)?.stroke);
  };

  /** Tell the tool to who draws and to who hears the name of the picture. */
  const handHas = (now: DrawTool | null): void => {
    gestures.setTool(now);
    nameCanvas(viewer.canvas, placeL.size > 0 ? now : null);
  };
  const annotations = () => annotator.getAnnotations() as unknown as AnnotationLike[];
  const navigatorDots = createNavigatorDots(viewer, annotations);

  let disposed = false;
  return {
    setAnnotations(next) {
      // Replace the in-store set (anvil viewer pattern: setAnnotations(_, true)). New sessions can't
      // hold degenerates (the log boundary rejects them — core session), but a LEGACY persisted log
      // might: filter those out LOUDLY so the SVG layer never renders NaN geometry. The note still
      // shows in the host's list (it reads the log) — visible divergence beats a silent one.
      const ok = (next as Array<{ id?: string }>).filter((a) => {
        if (!isDegenerateSelectorValue(selectorValue(a))) return true;
        console.warn(`[@render/mount] legacy log record ${String(a.id)} has degenerate geometry — marker not rendered`, a);
        return false;
      });
      foreign.clear();
      // A map is a cut of the world: percent of the world is not the place that was meant.
      const size = ts.kind === "xyz" ? undefined : openedContentSize(viewer);
      const shown = ok.map((a) => inPixels(a, size)).flatMap((a) => {
        const form = forEngine(a);
        if (!form) console.warn(`[@render/mount] the place of note ${String(a.id)} cannot be drawn — the note is only in the list`, a);
        else if (form !== a && a.id !== undefined) foreign.set(a.id, (a as W3CImageAnnotation).target);
        return form ?? [];
      });
      // The MountSurface contract takes W3CAnnotation[]; the OSD annotator's external model is
      // W3CImageAnnotation. setAnnotations accepts Partial<E>[] (replace mode) — a WADM record that
      // omits optional fields is still a valid partial. Narrow to that instead of erasing the type.
      const wasSelected = annotator.getSelected().length > 0;
      annotator.setAnnotations(shown as Partial<W3CImageAnnotation>[], true);
      if (wasSelected && annotator.getSelected().length === 0) emptiedByReplace++;
      navigatorDots.render(); // note positions may have moved — reconcile the navigator dots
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
    fitBounds: (id) => view.fitNote(annotations(), id),
    fitAll: view.fitAll,
    fitRegion: view.fitRegion,
    viewRegion: view.viewRegion,
    zoomIn: view.zoomIn,
    zoomOut: view.zoomOut,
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
    setNavigatorDots: navigatorDots.set,
    setOutlineEditable(on: boolean) {
      editable = on;
      paintHalo(selectedHaloId);
    },
    setDrawingEnabled(enabled: boolean) {
      annotator.setDrawingEnabled(enabled);
      drawing = enabled;
      handHas(drawing ? tool : null);
      paintHalo(selectedHaloId);
    },
    setDrawingTool(next) {
      tool = next;
      handHas(drawing ? tool : null);
      annotator.setDrawingTool(tool);
      // Annotorious defaults a mouse to "click" (corner, then corner), where dragging a box pans the
      // image instead. An outline keeps the default for the device: undefined restores it.
      annotator.setDrawingMode((tool === "rectangle" ? "drag" : undefined) as DrawingMode);
    },
    placeInMiddle,
    // The PUBLIC annotation list, not Annotorious internals: that store lookup proved fragile.
    markerScreenRects: (ids) => view.screenRects(annotations(), ids),
    onViewportChange: view.onChange,
    getZoomRatio: view.zoomRatio,
    destroy() {
      if (disposed) return;
      disposed = true;
      releaseSources(sources);
      frameOverlay.clear();
      halo.hide();
      handles.destroy();
      gestures.destroy();
      navigatorDots.clear();
      selectL.clear();
      createL.clear();
      placeL.clear();
      updateL.clear();
      deleteL.clear();
      annotator.destroy();
      viewer.destroy();
    },
    onSelect: (cb) => subscribe(selectL, cb),
    onCreate: (cb) => subscribe(createL, cb as (a: W3CImageAnnotation) => void),
    onPlace: (cb) => subscribe(placeL, cb as (a: W3CImageAnnotation) => void),
    onUpdate: (cb) => subscribe(updateL, cb as (a: W3CImageAnnotation) => void),
    onDelete: (cb) => subscribe(deleteL, cb),
  };
}
