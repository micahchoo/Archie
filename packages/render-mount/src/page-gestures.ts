// The gestures of a picture in a page that scrolls. The wheel and one finger move the page; with Ctrl or ⌘, and with two
// fingers, they move the picture. A mouse drags it as before, and the keys and the buttons stay.
//
// Prior art: Google Maps' `gestureHandling: "cooperative"`, and MapLibre's CooperativeGesturesHandler for the parts: the
// event goes on to the page, `touch-action: pan-x pan-y` gives one finger to the browser, and a touchmove with two fingers
// is refused to it.
import type OpenSeadragon from "openseadragon";

export type HeldBack = "wheel" | "touch";

export interface PageGestures {
  /** The page has the wheel and one finger now. Asked at each gesture. */
  shared: () => boolean;
  /** Somebody tried to move the picture with what is the page's. */
  onHeldBack: (by: HeldBack) => void;
}

type Tracker = Pick<OpenSeadragon.MouseTracker, "preProcessEventHandler">;

export function sharePageGestures(viewer: OpenSeadragon.Viewer, { shared, onHeldBack }: PageGestures): () => void {
  // Before OpenSeadragon counts the turn: it takes a quick second one away from the page without a word to `canvas-scroll`.
  const wheel = (tracker: Tracker | undefined): void => {
    if (!tracker) return;
    const own = tracker.preProcessEventHandler as ((e: OpenSeadragon.EventProcessInfo) => void) | null;
    tracker.preProcessEventHandler = (info: OpenSeadragon.EventProcessInfo) => {
      own?.(info);
      if (info.eventType !== "wheel" || !shared()) return;
      const e = info.originalEvent as WheelEvent;
      if (e.ctrlKey || e.metaKey) return;
      info.preventGesture = true;
      info.preventDefault = false;
      if (e.deltaY !== 0) onHeldBack("wheel");
    };
  };
  const { innerTracker, navigator } = viewer as unknown as { innerTracker?: Tracker; navigator?: { innerTracker?: Tracker } };
  wheel(innerTracker);
  wheel(navigator?.innerTracker); // the small map

  // A finger moves the picture a little before the browser takes it for its own scroll.
  const keepStill = (e: { pointerType?: string; preventDefaultAction?: boolean }): void => {
    if (e.pointerType !== "mouse" && shared()) e.preventDefaultAction = true;
  };
  viewer.addHandler("canvas-drag", keepStill as OpenSeadragon.EventHandler<OpenSeadragon.CanvasDragEvent>);
  viewer.addHandler("canvas-drag-end", keepStill as OpenSeadragon.EventHandler<OpenSeadragon.CanvasEvent>);

  const canvas = viewer.canvas as HTMLElement;
  let two = false; // until all fingers are up: the one that stays must not jump the page
  const start = (e: TouchEvent): void => { two = e.touches.length > 1; };
  const move = (e: TouchEvent): void => {
    if (!shared()) return;
    if (two && e.cancelable) e.preventDefault();
    else if (!two) onHeldBack("touch");
  };
  canvas.addEventListener("touchstart", start, { passive: true });
  canvas.addEventListener("touchmove", move, { passive: false });
  return () => {
    canvas.removeEventListener("touchstart", start);
    canvas.removeEventListener("touchmove", move);
  };
}
