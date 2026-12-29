// toCollection — Library -> IIIF Presentation 3 Collection (Library = Collection).
// Each Exhibit becomes a Manifest reference, in Library order. A cover that somebody chose is its thumbnail. One that
// Archie derives is not: its address is mostly a path in the site, and IIIF asks for a whole one. Without a thumbnail, a client
// takes a picture from the Manifest.

import type { Library } from "../model/model.js";
import { IIIF_PRESENTATION_CONTEXT, langMap, type IIIFCollection, type IIIFCollectionItem } from "./presentation.js";
import { chosenCover } from "./exhibits.js";
import { rightsProps } from "./rights.js";

export interface CollectionOptions {
  baseUrl?: string;
}

export function toCollection(library: Library, opts: CollectionOptions = {}): IIIFCollection {
  const baseUrl = opts.baseUrl ?? "";
  const items: IIIFCollectionItem[] = library.exhibits.filter((e) => !e.unlisted).map((e) => [e, chosenCover(e)] as const).map(([e, cover]) => ({
    id: `${baseUrl}${e.slug}/manifest.json`,
    type: "Manifest",
    label: langMap(e.title),
    ...(cover !== undefined ? { thumbnail: [{ id: cover, type: "Image" as const }] } : {}),
  }));
  return {
    "@context": IIIF_PRESENTATION_CONTEXT,
    id: `${baseUrl}collection.json`,
    type: "Collection",
    label: langMap(library.title ?? "Library"),
    ...(library.summary !== undefined ? { summary: langMap(library.summary) } : {}),
    ...rightsProps(library),
    items,
  };
}
