import type OpenSeadragon from "openseadragon";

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
 */
export function followSmall(
  viewer: OpenSeadragon.Viewer,
  tileSource: OpenSeadragon.TiledImageOptions["tileSource"],
  { fits, onPicture, onSmall }: {
    /** May this image be shown? */
    fits: (image: OpenSeadragon.TiledImage) => boolean;
    onPicture: (arrived: boolean) => void;
    onSmall: (here: boolean) => void;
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
  const failed = (): void => { if (!closed) onPicture(false); };
  viewer.addTiledImage({
    tileSource,
    error: failed,
    success(e) {
      const image = (e as unknown as { item: OpenSeadragon.TiledImage }).item;
      if (!fits(image)) {
        viewer.world.removeItem(image);
        failed();
        return;
      }
      const said = small.getContentSize(), is = image.getContentSize();
      const same = Math.abs(is.x / said.x - 1) < 0.005 && Math.abs(is.y / said.y - 1) < 0.005;
      watchPicture(viewer, onPicture, image, same ? small : undefined);
      if (same) return;
      viewer.removeHandler("tile-loaded", seen);
      viewer.world.removeItem(small);
      viewer.viewport.goHome(true);
      onSmall(false);
    },
  });
}
