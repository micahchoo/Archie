import type { Library } from "@render/core";
import type { PublishDeps } from "./publish-flows.svelte.js";

/** The inert `PublishDeps` the publish-flow tests share: a never-deployed library (relative ids), no
 *  notes, no folder sink. A test passes only what it varies. */
export const publishDeps = (library: () => Library, over: Partial<PublishDeps> = {}): PublishDeps => ({
  publishBase: () => "",
  flushExhibit: async () => {},
  loadAllLogs: async () => ({}),
  buildFullLibrary: library,
  canFolder: () => false,
  currentZipName: () => "lib.archie.zip",
  isLinkedFolder: async () => false,
  tell: () => {},
  ...over,
});
