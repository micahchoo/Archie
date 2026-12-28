// Test double for OverlayView: a picture whose camera, frames and taps the test drives.
import type { OverlayView } from "./read-overlay.js";

export function fakeView() {
  let camera = { scale: 1, x: 0, y: 0 };
  let onFrame = (): void => {};
  let onTap: Parameters<OverlayView["onTap"]>[0] = () => {};
  const element = document.createElement("div");
  return {
    element,
    toScreen: (x: number, y: number) => ({ x: x * camera.scale + camera.x, y: y * camera.scale + camera.y }),
    onChange: (cb: () => void) => { onFrame = cb; },
    onTap: (cb: typeof onTap) => { onTap = cb; },
    marks: () => [...element.querySelectorAll<SVGElement>("g > [role]")],
    move(to: typeof camera) { camera = to; onFrame(); },
    tap(at: { x: number; y: number }, slack = 0) { onTap(at, slack); },
  } satisfies OverlayView & Record<string, unknown>;
}
