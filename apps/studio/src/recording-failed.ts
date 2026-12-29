import { ASSET_PREFIX } from "@render/core";

/** What the player says about an imported recording that did not load. The web view gives one error for a damaged file and for
 *  one that it cannot play, so nothing here may say which of them it is.
 *  On the desktop `source` tells more: it is an address of the disk when the file was found, and else the name in the library.
 *  Some copies of the app for Linux play nothing (ADR-0035), and to add the file again there would only make a second copy. */
export function recordingFailed(desktop: boolean, source: string): string {
  if (!desktop) return "The file may be missing or damaged, or this browser may not be able to play its format. If you still have the file, you can use Add media to add it again.";
  if (source.startsWith(ASSET_PREFIX)) return "Archie could not find or read the file in its library folder. If you moved it, put it back.";
  return "This app cannot play it. The file is still in your library, and Archie did not change it. Archie in a web browser may play it. On Linux, so may the Flatpak of Archie.";
}
