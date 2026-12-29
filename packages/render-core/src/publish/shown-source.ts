// The second lock on a hidden item (`AObject.hidden`). A public copy does not have it: that is the first lock, and the one
// that keeps the promise (public-library.ts). But people also put a working copy on the web, and the file still has all of
// it. So no reader SHOWS a hidden item, whatever it opens: it reads each file of a library through this.
import type { JsonSource } from "./read.js";
import type { ArchieMarker } from "./marker.js";
import type { ExhibitsJson } from "../iiif/exhibits.js";
import type { ImageIndex } from "../iiif/image-index.js";
import type { IIIFManifest } from "../iiif/presentation.js";
import { withoutHiddenItems } from "../iiif/manifest.js";
import { mapTexts, withoutHiddenLinks } from "./hidden-links.js";

const MANIFEST = /^([^/]+)\/manifest\.json$/;

/** `marker`: the library's `archie.json`, when the caller has read it; null when there is none. */
export function shownSource(source: JsonSource, marker?: Partial<ArchieMarker> | null): JsonSource {
  let marked: Promise<Partial<ArchieMarker> | null> | undefined, asked: Promise<ImageIndex | null> | undefined;
  /** The index names what is hidden. A site says in its marker that it is a copy for the public, and has nothing hidden. */
  const isPublic = async () => (await (marked ??= marker === undefined ? source.getOptional<Partial<ArchieMarker>>("archie.json").catch(() => null) : Promise.resolve(marker)))?.history === "present";
  /** The file is large in a large library, so the reader that asks for it after the names were read gets the same answer, once.
   *  A later read asks again, because the site can have been published anew. A request that failed is not kept. */
  let handed = false;
  function ask(): Promise<ImageIndex | null> {
    const answer = source.getOptional<ImageIndex>("images.json").catch((e: unknown) => { if (asked === answer) asked = undefined; throw e; });
    return asked = answer;
  }
  const index = async () => (await isPublic() ? null : (asked ?? ask()).catch(() => null));
  async function images(): Promise<ImageIndex | null> {
    if (await isPublic()) return source.getOptional<ImageIndex>("images.json");
    const kept = handed ? undefined : asked;
    handed = true;
    return kept ?? ask();
  }

  async function shown<T>(path: string, doc: T, index: ImageIndex | null): Promise<T> {
    const own = MANIFEST.test(path) ? withoutHiddenItems(doc as IIIFManifest) as T : doc;
    if (!index?.hidden) return own;
    const clean = mapTexts(own, withoutHiddenLinks(index.hidden)(path.includes("/") ? path.split("/")[0] : undefined));
    if (path === "images.json") { const { hidden: _names, ...rest } = clean as ImageIndex; return rest as T; }
    if (path !== "exhibits.json") return clean;
    const { exhibits, ...rest } = clean as ExhibitsJson;
    return { ...rest, exhibits: exhibits.map(({ cover, ...card }) => {
      const next = cover || index.images.find((image) => image.exhibitSlug === card.slug && image.thumbnail)?.thumbnail;
      return next ? { ...card, cover: next } : card;
    }) } as T;
  }
  return {
    get: async <T>(path: string) => { const [doc, names] = await Promise.all([source.get<T>(path), index()]); return shown(path, doc, names); },
    getOptional: async <T>(path: string) => {
      if (path === "archie.json") return source.getOptional<T>(path);
      if (path === "images.json") { const doc = await images(); return doc && shown(path, doc as T, doc); }
      const [doc, names] = await Promise.all([source.getOptional<T>(path), index()]);
      return doc === null ? null : shown(path, doc, names);
    },
  };
}
