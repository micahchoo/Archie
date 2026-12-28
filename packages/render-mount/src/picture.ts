import type OpenSeadragon from "openseadragon";

/**
 * Tells once when the first part of the picture is here (true), or that no part of it could load (false).
 * A viewer is "open" as soon as the size of the image is known, so an open viewer can still be blank.
 */
export function watchPicture(viewer: OpenSeadragon.Viewer, onPicture: (arrived: boolean) => void): void {
  // OSD calls a view "fully loaded" when it has nothing more to ask for, and it does not ask again for a
  // part that failed.
  const image = viewer.world.getItemAt(0);
  let failed = false;
  const settled = (e: { fullyLoaded?: boolean }): void => { if (e.fullyLoaded && failed) onPicture(false); };
  viewer.addOnceHandler("tile-load-failed", () => { failed = true; });
  image.addHandler("fully-loaded-change", settled);
  viewer.addOnceHandler("tile-loaded", () => {
    image.removeHandler("fully-loaded-change", settled);
    onPicture(true);
  });
}
