// The items of all exhibits as one list of things to change: one act, and one Undo (details-edits.ts).
import type { DetailsOf, DetailsPatch } from "./details-edits.js";
import type { ObjectMetaPatch } from "./library-meta-reducers.js";
import type { ExhibitMeta } from "./store.js";

/** The key of an item in the whole library: two exhibits of an old library can both have an item "o1". */
export const itemKey = (slug: string, id: string): string => `${slug}/${id}`;

export function libraryItemDetails({ exhibits, patchObjects, offer, show }: {
  /** The author's own, as they are now: an example is never changed from here. */
  exhibits: () => readonly ExhibitMeta[];
  patchObjects: (slug: string, patches: ReadonlyMap<string, ObjectMetaPatch>) => void;
  offer: DetailsOf["offer"];
  /** After an Undo: bring these items into view, by key. */
  show: DetailsOf["show"];
}): DetailsOf {
  return {
    many: "items",
    now: () => new Map(exhibits().flatMap((e) => e.objects.map((o) => [itemKey(e.slug, o.id), o] as const))),
    put: (patches) => {
      const bySlug = new Map<string, Map<string, DetailsPatch>>();
      for (const [key, patch] of patches) {
        const at = key.indexOf("/"), slug = key.slice(0, at); // an address has no stroke in it
        bySlug.set(slug, (bySlug.get(slug) ?? new Map()).set(key.slice(at + 1), patch));
      }
      for (const [slug, some] of bySlug) patchObjects(slug, some);
    },
    offer,
    show: (keys) => show(keys.slice(0, 20)), // the page goes to the first one it finds
  };
}
