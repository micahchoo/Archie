// "Use as cover": which item stands for an exhibit in the library, in the gallery and on its text page (ADR-0036).
import { canBeCover } from "@render/core";
import { coverOf } from "./gallery-data.js";
import type { ExhibitMeta } from "./store.js";

export const USE_AS_COVER = "Use as cover";

/** Null: it cannot be the cover, or it is the only item, which is the cover without a choice. */
export function coverChoice(exhibit: ExhibitMeta | null | undefined, id: string): "is" | "can be" | null {
  const item = exhibit?.objects.find((o) => o.id === id);
  if (!exhibit || !item || exhibit.objects.length < 2) return null;
  return coverOf(exhibit)?.objectId === id ? "is" : canBeCover(item) ? "can be" : null;
}
