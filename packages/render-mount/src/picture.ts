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

/**
 * Tells when the first part of the picture is here (true), or that no part of it could load (false).
 * A viewer is "open" as soon as the size of the image is known, so an open viewer can still be blank.
 * With a small copy under the picture, true comes when the view is complete: until then the copy fills the gaps.
 */
export function watchPicture(
  viewer: OpenSeadragon.Viewer,
  onPicture: (arrived: boolean) => void,
  image = viewer.world.getItemAt(0),
  small?: OpenSeadragon.TiledImage,
): void {
  let arrived = false;
  let failed = false;
  const lost = (e: { tiledImage: OpenSeadragon.TiledImage }): void => { if (e.tiledImage === image) failed = true; };
  const loaded = (e: { tiledImage: OpenSeadragon.TiledImage }): void => {
    if (e.tiledImage !== image) return;
    viewer.removeHandler("tile-loaded", loaded);
    arrived = true;
    if (!small) end();
  };
  // OSD calls a view "fully loaded" when it has nothing more to ask for, and it does not ask again for a
  // part that failed.
  const settled = (e: { fullyLoaded?: boolean }): void => {
    if (!e.fullyLoaded) return;
    if (arrived) end();
    else if (failed) onPicture(false);
  };
  const end = (): void => {
    image.removeHandler("fully-loaded-change", settled);
    viewer.removeHandler("tile-load-failed", lost);
    if (small && !failed) viewer.world.removeItem(small); // it stays under a picture with a hole in it
    onPicture(true);
  };
  viewer.addHandler("tile-load-failed", lost);
  viewer.addHandler("tile-loaded", loaded);
  image.addHandler("fully-loaded-change", settled);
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
    onPicture: (arrived: boolean) => void;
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
  const settled = (arrived: boolean): void => {
    if (drawing) dropSmall();
    if (drawing && !arrived) onSmall(false);
    onPicture(arrived);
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
