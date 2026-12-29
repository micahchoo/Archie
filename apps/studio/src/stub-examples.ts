// For tests of a start: these exhibits are the examples of this Archie.
import type { ExampleMark, Examples } from "./seed-data.js";
import type { ExhibitMeta } from "./store.js";

export const markOf = (e: ExhibitMeta): ExampleMark => ({ slug: e.slug, seedVersion: e.seedVersion!, items: e.objects.length, first: e.objects[0]?.source });
export const examplesOf = (...exhibits: ExhibitMeta[]): Examples => ({ marks: exhibits.map(markOf), load: async () => exhibits });
