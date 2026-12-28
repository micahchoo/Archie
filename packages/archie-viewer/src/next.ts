// The next <archie-viewer>: the reader of Archie's own Viewer (packages/reader) as an element, with the exports of
// index.ts. It stands beside the present one, in dist-next/, until published sites change over to it.
import { defineArchieViewer } from "@render/reader/element";
import type { ReadSurface } from "@render/mount/read";
import type { OpenObjectOptions } from "./reader-guards.js";

export { ArchieViewerElement, defineArchieViewer } from "@render/reader/element";
export {
  openLibraryFromFile,
  openLibraryFromSrc,
  openLibraryFromTree,
  openZipBytes,
  openFilesystem,
  readExhibit,
  SRC_MAX_BYTES,
  type LoadedLibrary,
} from "./load.js";
export { isRemoteSource, OfflineRemoteBlockedError, type OpenObjectOptions } from "./reader-guards.js";

/** Mount the bare read-only picture of one object, for a page that has its own controls. The code for it loads on
 *  the first call. */
export async function openObject(container: HTMLElement, opts: OpenObjectOptions): Promise<ReadSurface> {
  const { openObject: open } = await import("./reader.js");
  return open(container, opts);
}

defineArchieViewer();
