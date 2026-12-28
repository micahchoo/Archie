// Navigator note-dots (Archie-c1d9) — tiny dots INSIDE the OSD navigator marking where each note lives on
// the whole image. Appended as CHILDREN of the navigator element so they inherit its position AND its
// auto-fade (a sibling fixed layer would float on over a faded navigator). The navigator shows the whole
// image aspect-fit, so a note's image-space centre maps via the pure imageToNavigatorPixel letterbox fit;
// positions are static in navigator space (recomputed on resize / annotation change, not per pan frame).

import type OpenSeadragon from "openseadragon";
import { selectorBBox, selectorOf, type AnnotationLike } from "@render/core";
import { openedContentSize } from "./fitbounds.js";
import { imageToNavigatorPixel, type NavigatorDot } from "./marker-dots.js";

export interface NavigatorDots {
  /** Replace the set of dots. */
  set(dots: NavigatorDot[]): void;
  /** Place the dots again: the notes changed. */
  render(): void;
  clear(): void;
}

export function createNavigatorDots(viewer: OpenSeadragon.Viewer, annotations: () => readonly AnnotationLike[]): NavigatorDots {
  let dots: NavigatorDot[] = [];
  const els = new Map<string, HTMLElement>();

  const render = (): void => {
    const nav = (viewer as unknown as { navigator?: { element?: HTMLElement } }).navigator?.element;
    if (!nav) return; // locator off — nothing to plot into
    for (const [id, el] of els) {
      if (!dots.some((d) => d.id === id)) { el.remove(); els.delete(id); }
    }
    const size = openedContentSize(viewer);
    if (!size) return; // image not painted yet — render runs again on resize
    const byId = new Map(annotations().map((a) => [a.id, a]));
    for (const d of dots) {
      const selector = selectorOf(byId.get(d.id));
      const box = selector && selectorBBox(selector);
      const px = box
        ? imageToNavigatorPixel({ x: box.x + box.w / 2, y: box.y + box.h / 2 }, { w: size.width, h: size.height }, { w: nav.clientWidth, h: nav.clientHeight })
        : null;
      let el = els.get(d.id);
      if (!px) { el?.remove(); els.delete(d.id); continue; } // whole-object/bare-IRI note → no dot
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
        nav.appendChild(el);
        els.set(d.id, el);
      }
      el.style.left = `${px.x}px`;
      el.style.top = `${px.y}px`;
      el.style.background = d.colour;
    }
  };
  // The navigator re-lays-out on viewer resize; note dots are otherwise static (whole-image map).
  viewer.addHandler("resize", render);

  return {
    set(next) { dots = next; render(); },
    render,
    clear() {
      for (const el of els.values()) el.remove();
      els.clear();
    },
  };
}
