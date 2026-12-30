import type OpenSeadragon from "openseadragon";
import type { ResolvedTileSources } from "./osd-open.js";

/** A small copy of the picture, to look at until the picture itself is drawn. */
export interface SmallPicture {
  url: string;
  /** The size of the PICTURE, not of the copy: it puts the copy, the marks and the camera where they stay. */
  width: number;
  height: number;
}

/** The small copy as an image for OSD: one tile, as large as the picture. So the world has the picture's own
 *  coordinates before the picture's server has said a word. */
export const smallTile = (small: SmallPicture) => ({
  tileSource: { type: "legacy-image-pyramid", levels: [small] },
  // As the thumbnails' <img> asks for it. Another mode is another request, and can be refused.
  crossOriginPolicy: false as const,
});

/** How often a part of a picture that did not arrive is asked for again: a phone that changes network loses what was on
 *  its way. OSD's own number is 0, and a part stayed blurred until the visitor opened the item anew. */
export const TILE_RETRY = { tileRetryMax: 2, tileRetryDelay: 1500 };

/** `again` asks once more for the parts that did not come, with the view as it is. */
export type OnPicture = (arrived: boolean, again?: () => void) => void;

/**
 * Tells when the first part of the picture is here (true), or that no part of it could load (false).
 * A viewer is "open" as soon as the size of the image is known, so an open viewer can still be blank.
 * With a small copy under the picture, true comes when the view is complete: until then the copy fills the gaps.
 *
 * False comes also later, when nothing came for the view that somebody went to: one part of a map from the browser's
 * own cache, drawn as large as the window, is no picture. A hole in a view is not told. A true follows when it is here.
 */
export function watchPicture(
  viewer: OpenSeadragon.Viewer,
  onPicture: OnPicture,
  image = viewer.world.getItemAt(0),
  small?: OpenSeadragon.TiledImage,
): void {
  let arrived = false, told: boolean | undefined;
  const missing = new Map<OpenSeadragon.Tile, number>(); // how often each part was asked for in vain
  const tell = (now: boolean): void => {
    if (told === now) return;
    told = now;
    onPicture(now, !now && arrived ? again : undefined);
  };
  const again = (): void => {
    told = undefined;
    for (const tile of missing.keys()) tile.exists = true; // OSD asks no more for a part that it takes for absent
    missing.clear();
    image.setClip(image.getClip()); // it looks anew at what its view needs. `redraw` only paints
  };
  const isGone = (times: number): boolean => times > TILE_RETRY.tileRetryMax;
  viewer.addHandler("tile-load-failed", (e: { tiledImage: OpenSeadragon.TiledImage; tile: OpenSeadragon.Tile; message?: string }) => {
    if (e.tiledImage !== image) return;
    // A server that was silent for the whole timeout has had its time. The visitor does not wait for it three times.
    missing.set(e.tile, /timeout/.test(e.message ?? "") ? Infinity : (missing.get(e.tile) ?? 0) + 1);
    settled();
  });
  viewer.addHandler("tile-loaded", (e: { tiledImage: OpenSeadragon.TiledImage; tile: OpenSeadragon.Tile }) => {
    if (e.tiledImage !== image) return;
    missing.delete(e.tile);
    arrived = true;
    if (!small && told === undefined && missing.size === 0) tell(true);
  });
  // OSD calls a view "fully loaded" also while a part that failed waits for its next turn, and does not say it again
  // after that.
  const settled = (): void => {
    if (!image.getFullyLoaded()) return;
    if (!arrived) {
      if (missing.size > 0 && [...missing.values()].every(isGone)) tell(false);
      return;
    }
    const view = viewer.viewport.getBounds();
    const lacks = [...missing].filter(([tile]) => tile.bounds.intersection(view));
    if (!lacks.every(([, times]) => isGone(times))) return;
    const sharpest = Math.max(...lacks.map(([tile]) => tile.level)); // -Infinity: nothing is missing
    if (lacks.length > 0 && !(image.getTilesToDraw() as { tile: OpenSeadragon.Tile }[]).some(({ tile }) => tile.level >= sharpest)) return tell(false);
    if (small && missing.size === 0) viewer.world.removeItem(small); // it stays under a picture with a hole in it
    tell(true);
  };
  image.addHandler("fully-loaded-change", settled);
  viewer.addHandler("animation-finish", settled); // back to a view that is here, or on to one that is known to be gone
}

/**
 * Put the picture over its small copy, which is open already.
 * `onSmall(true)`: the copy can be seen. `onSmall(false)`: it is gone, because the picture has another size than
 * its manifest says. The camera is at the start again then, and what the host put on the copy is in a wrong place.
 * (With `drawing`, also because no part of the picture could load.)
 */
export function followSmall(
  viewer: OpenSeadragon.Viewer,
  sources: Promise<ResolvedTileSources>,
  { fits = () => true, onPicture, onSmall, drawing }: {
    /** May this image be shown? */
    fits?: (image: OpenSeadragon.TiledImage) => boolean;
    onPicture: OnPicture;
    onSmall: (here: boolean) => void;
    /** For a surface that an author draws on. What is drawn is stored in the picture's own pixels, so the copy stays only
     *  under a picture of exactly the size that was said, and it goes when the picture fails. */
    drawing?: {
      /** The picture has told its size: a place on the canvas is a place on the picture from now on. */
      onSize: () => void;
      /** There is no picture, and nothing to draw on. */
      onLost: () => void;
    } | undefined;
  },
): void {
  const small = viewer.world.getItemAt(0);
  let closed = false;
  viewer.addOnceHandler("before-destroy", () => { closed = true; });
  const seen = (e: { tiledImage: OpenSeadragon.TiledImage }): void => {
    if (e.tiledImage !== small) return;
    viewer.removeHandler("tile-loaded", seen);
    onSmall(true);
  };
  viewer.addHandler("tile-loaded", seen);
  const dropSmall = (): void => {
    viewer.removeHandler("tile-loaded", seen);
    viewer.world.removeItem(small);
  };
  const failed = (): void => {
    if (closed) return;
    if (drawing) drawing.onLost();
    else onPicture(false);
  };
  let first = true;
  const settled: OnPicture = (arrived, again) => {
    if (drawing && first) dropSmall();
    if (drawing && first && !arrived) onSmall(false);
    first = false;
    onPicture(arrived, again);
  };
  void sources.then(({ tileSources }) => closed || viewer.addTiledImage({
    tileSource: tileSources as OpenSeadragon.TiledImageOptions["tileSource"],
    error: failed,
    success(e) {
      const image = (e as unknown as { item: OpenSeadragon.TiledImage }).item;
      if (!fits(image)) {
        viewer.world.removeItem(image);
        failed();
        return;
      }
      const said = small.getContentSize(), is = image.getContentSize();
      const slack = drawing ? 0 : 0.005;
      const same = Math.abs(is.x / said.x - 1) <= slack && Math.abs(is.y / said.y - 1) <= slack;
      watchPicture(viewer, settled, image, same ? small : undefined);
      if (!same) {
        dropSmall();
        viewer.viewport.goHome(true);
        onSmall(false);
      }
      drawing?.onSize();
    },
  }));
}
