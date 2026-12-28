// The camera both mounts share, over a fake OSD viewer whose viewport is measured in image pixels.
import { describe, it, expect, vi } from "vitest";
import type OpenSeadragon from "openseadragon";
import { createView } from "./view.js";
import type { AnnotationLike, TileSource } from "@render/core";

const image: TileSource = { kind: "image", url: "blob:x" };
const map = { kind: "xyz", template: "https://t/{z}/{x}/{y}.png", maxZoom: 2, bounds: [-90, -40, 90, 40] } as unknown as TileSource;

function setup(ts: TileSource, zoom = 1, noteMargin?: number) {
  const handlers = new Map<string, (e: unknown) => void>();
  const fits: Array<{ x: number; y: number; width?: number; w?: number; height?: number; h?: number }> = [];
  const viewport = {
    imageToViewportRectangle: (x: { x: number; y: number; width: number; height: number } | number, y?: number, w?: number, h?: number) =>
      typeof x === "number" ? { x, y, w, h } : { ...x },
    imageToViewerElementCoordinates: (p: { x: number; y: number }) => ({ x: p.x * zoom, y: p.y * zoom }),
    fitBounds: vi.fn((r, _still?: boolean) => { fits.push(r); }),
    getZoom: () => zoom,
    getHomeZoom: () => 1,
    goHome: vi.fn((_still?: boolean) => {}),
    getAspectRatio: () => 1,
    zoomBy: vi.fn((_factor: number, _at?: unknown, _still?: boolean) => {}),
    applyConstraints: vi.fn(),
  };
  const element = document.createElement("div");
  element.getBoundingClientRect = () => ({ left: 100, top: 10 }) as DOMRect;
  const viewer = {
    viewport, element,
    world: { getItemAt: () => ({ getContentSize: () => ({ x: 1000, y: 800 }) }) },
    addHandler: (name: string, cb: (e: unknown) => void) => handlers.set(name, cb),
    removeHandler: (name: string) => handlers.delete(name),
  } as unknown as OpenSeadragon.Viewer;
  const view = createView(viewer, element, ts, noteMargin);
  return { view, viewport, element, fits, scroll: (n: number) => handlers.get("canvas-scroll")!({ scroll: n }) };
}

describe("fitRegion", () => {
  it("keeps a cited region inside the opened image, and shows the whole image when the region misses it", () => {
    const { view, fits } = setup(image);
    view.fitRegion("xywh=pixel:900,700,400,400"); // runs past the right and bottom edges
    expect(fits[0]!.x + fits[0]!.w!).toBe(1000);
    expect(fits[0]!.y + fits[0]!.h!).toBe(800);
    view.fitRegion("xywh=pixel:5000,5000,10,10"); // a smaller image was swapped in under the note
    expect(fits[1]).toEqual({ x: 0, y: 0, w: 1000, h: 800 });
  });

  it("a time (t=) moves nothing: an image has none", () => {
    const { view, fits } = setup(image);
    view.fitRegion("t=12.5,30");
    expect(fits).toHaveLength(0);
  });
});

it("a note takes a third of an author's view, so that the surroundings stay in it, and Fit shows the whole picture", () => {
  const { view, viewport, fits } = setup(image, 1, 2);
  view.fitNote([{ id: "n", target: { source: "c", selector: { type: "FragmentSelector", conformsTo: "x", value: "xywh=pixel:400,400,50,40" } } }], "n");
  expect(fits).toEqual([{ x: 350, y: 360, w: 150, h: 120 }]);
  view.fitAll();
  expect(viewport.goHome).toHaveBeenCalledOnce();
});

describe("a visitor who asked for no motion", () => {
  it("is at the note, and back at the whole picture, at once", () => {
    const asked = vi.spyOn(window, "matchMedia").mockReturnValue({ matches: true } as MediaQueryList);
    const { view, viewport, scroll } = setup(image);
    view.fitRegion("xywh=pixel:100,100,50,50");
    for (let n = 0; n < 5; n++) scroll(-1);
    expect([viewport.fitBounds.mock.calls[0]![1], viewport.goHome.mock.calls[0]![0]]).toEqual([true, true]);
    asked.mockReturnValue({ matches: false } as MediaQueryList); // the choice can change while the picture is open
    view.fitRegion("xywh=pixel:100,100,50,50");
    expect(viewport.fitBounds.mock.calls[1]![1]).toBe(false);
    asked.mockRestore();
  });
});

describe("the − and + beside the zoom", () => {
  it("go one step nearer and one step back, inside the limits of the picture", () => {
    const { view, viewport } = setup(image, 4);
    view.zoomIn();
    view.zoomOut();
    expect(viewport.zoomBy.mock.calls.map((c) => c[0])).toEqual([2, 0.5]);
    expect(viewport.applyConstraints).toHaveBeenCalledTimes(2);
  });

  it("do not go out past the whole picture: a step that would shows all of it", () => {
    const { view, viewport } = setup(image, 1.5);
    view.zoomOut();
    expect(viewport.zoomBy).not.toHaveBeenCalled();
    expect(viewport.goHome).toHaveBeenCalledOnce();
  });

  it("do not go out past the region of a bounded map: there, a step back shows the whole region", () => {
    const { view, viewport, fits } = setup(map); // opens on its region, which is the lowest zoom it has
    view.zoomOut();
    expect(viewport.zoomBy).not.toHaveBeenCalled();
    expect(fits[1]).toEqual(expect.objectContaining({ x: fits[0]!.x, y: fits[0]!.y }));
    view.zoomIn();
    expect(viewport.zoomBy.mock.calls[0]![0]).toBe(2);
  });
});

describe("the way back to the whole picture", () => {
  it("is five notches out with the wheel, without one in between them", () => {
    const { viewport, scroll } = setup(image);
    for (const n of [-1, -1, -1, -1, 1, -1, -1, -1, -1]) scroll(n);
    expect(viewport.goHome).not.toHaveBeenCalled();
    scroll(-1);
    expect(viewport.goHome).toHaveBeenCalledOnce();
  });

  it("on a bounded map is the region it opened on", () => {
    const { viewport, fits, scroll } = setup(map);
    expect(fits).toHaveLength(1); // opens framed (ADR-0015)
    for (let i = 0; i < 5; i++) scroll(-1);
    expect(viewport.goHome).not.toHaveBeenCalled();
    expect(fits[1]).toMatchObject({ x: fits[0]!.x, y: fits[0]!.y, width: fits[0]!.width, height: fits[0]!.height });
  });
});

it("a region larger than a bounded map shows the map, not a place outside it", () => {
  const { view, fits } = setup(map);
  view.fitRegion("xywh=0,0,1000000000,1000000000");
  expect(fits[1]).toMatchObject({ x: fits[0]!.x, y: fits[0]!.y, width: fits[0]!.width, height: fits[0]!.height });
});

describe("what a host reads", () => {
  it("the zoom against the whole picture, and its band on the element", () => {
    const { view, element } = setup(image, 9);
    expect(view.zoomRatio()).toBe(9);
    expect(element.dataset.archieZoom).toBe("near");
  });

  it("the marks' rectangles on the page; null for a note without a region and for an unknown id", () => {
    const { view } = setup(image, 2);
    const notes: AnnotationLike[] = [
      { id: "box", target: { selector: { type: "FragmentSelector", value: "xywh=pixel:10,20,30,40" } } },
      { id: "whole", target: "canvas" },
    ];
    expect(view.screenRects(notes, ["box", "whole", "other"])).toEqual({
      box: { left: 120, top: 50, right: 180, bottom: 130 }, whole: null, other: null,
    });
  });
});
