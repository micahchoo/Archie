// What a file is called in a copy for others (ADR-0034): the id of its item, and an ending. The stored name has the name that
// the file had on the author's disk, and that can say what nobody else should read.
import { endingFor } from "../mime-from-name.js";
import type { AObject } from "../model/model.js";
import { ASSET_PREFIX, THUMB_PREFIX } from "./asset-prefix.js";

export interface PublicNames {
  /** `written`: the item as it goes out, when its file is another one than was asked for (`AssetInstead`). */
  asset(item: AObject, written?: AObject): string;
  /** For the name of an original in the store. */
  original(stored: string): string;
  /** The item with the working addresses of its files (`/assets/…`) under these names. */
  working(item: AObject, written?: AObject): AObject;
}

/** For the items of one exhibit. Two items with one file have one name, that of the first. A turn makes another picture under
 *  the same id, so its name says how far it was turned: a browser would show the old picture under the turned notes. The same for another file
 *  (`replaced`). */
export function publicNames(items: readonly AObject[]): PublicNames {
  const assets = new Map<string, string>(), originals = new Map<string, string>();
  for (const { id, source, turned, replaced, originalName } of items) {
    if (!assets.has(source)) assets.set(source, `${id}${replaced ? `.${replaced}` : ""}${turned ? `.r${turned}` : ""}`);
    if (originalName !== undefined && !originals.has(originalName)) originals.set(originalName, id);
  }
  const asset: PublicNames["asset"] = (item, written = item) => assets.get(item.source)! + endingFor(written.source, written.format);
  return {
    asset,
    original: (stored) => originals.get(stored)! + endingFor(stored),
    working: (item, written = item) => (item.source.startsWith(ASSET_PREFIX)
      ? { ...written, source: ASSET_PREFIX + asset(item, written), ...(written.thumbnail?.startsWith(THUMB_PREFIX) ? { thumbnail: THUMB_PREFIX + asset(item, written) } : {}) }
      : written),
  };
}

/** The names that the files have in the author's own copies. */
export const STORED_NAMES: PublicNames = { asset: (item, written = item) => written.source.slice(ASSET_PREFIX.length), original: (stored) => stored, working: (item, written = item) => written };
