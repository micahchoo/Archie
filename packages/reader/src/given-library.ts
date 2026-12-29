import type { ViewerRoute } from "@render/core";
import type { OpenLibrary } from "./published.js";

/** How a page around the reader takes part in what the reader opens. */
export interface GivenLibrary {
  /** Open the page's own library. Without it, the visitor is asked for one. */
  open?(library: OpenLibrary): Promise<void>;
  /** The place that the page wants to show first, in the library that is now open. Null when it lies past what the
   *  library holds. */
  start(library: OpenLibrary): Promise<ViewerRoute | null>;
  /** The page chose this library, so the visitor is not asked for another one, also when it cannot open. */
  readonly fixed: boolean;
  /** Where that library is, if it has an address. */
  readonly src?: string | undefined;
  /** The place that the page's address or `target` names, before the library is open. Only to ask for its code early:
   *  `start` decides. */
  readonly likely?: ViewerRoute | undefined;
}
