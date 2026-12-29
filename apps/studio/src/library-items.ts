// The items of all exhibits as one list of things to change: one act, and one Undo (details-edits.ts).
import type { DetailsOf, DetailsPatch, DetailsPatches } from "./details-edits.js";
import type { ObjectMetaPatch } from "./library-meta-reducers.js";
import type { ExhibitMeta } from "./store.js";

/** The key of an item in the whole library: two exhibits of an old library can both have an item "o1". */
export const itemKey = (slug: string, id: string): string => `${slug}/${id}`;

export function libraryItemDetails({ exhibits, patchItems, offer, show }: {
  /** The author's own, as they are now: an example is never changed from here. */
  exhibits: () => readonly ExhibitMeta[];
  patchItems: (bySlug: ReadonlyMap<string, ReadonlyMap<string, ObjectMetaPatch>>) => void;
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
      patchItems(bySlug);
    },
    offer,
    show: (keys) => show(keys.slice(0, 20)), // the page goes to the first one it finds
  };
}

/** Things of two kinds in one act with one Undo, which is offered and shown where the first kind has its line. */
export function together(...both: readonly [[DetailsOf, DetailsPatches], [DetailsOf, DetailsPatches]]): { of: DetailsOf; patches: DetailsPatches } {
  const mark = <T>(m: ReadonlyMap<string, T>, i: number) => [...m].map(([id, v]) => [`${i}:${id}`, v] as const);
  const ofKind = <T>(m: ReadonlyMap<string, T>, i: number) => new Map([...m].filter(([key]) => key.startsWith(`${i}:`)).map(([key, v]) => [key.slice(2), v]));
  const [[first], [second]] = both;
  return {
    patches: new Map(both.flatMap(([, patches], i) => mark(patches, i))),
    of: {
      many: "things",
      now: () => new Map(both.flatMap(([of], i) => mark(of.now(), i))),
      put: (patches) => both.forEach(([of], i) => { const its = ofKind(patches, i); if (its.size > 0) of.put(its); }),
      offer: first.offer,
      show: (keys) => { const [a, b] = ["0:", "1:"].map((kind) => keys.filter((key) => key.startsWith(kind)).map((key) => key.slice(2))); if (a!.length > 0) first.show(a!); else second.show(b!); },
    },
  };
}
