// A stored file name that a disk takes. An item from before 28 December 2026 can have a longer one: the browser's store
// takes any length. The author's own copies have the stored names, so there it gets a shorter one, and in the library when
// that opens a copy. It goes into the item and onto the file together, so an older Archie finds the file too.
import type { AObject, Library } from "../model/model.js";
import { ASSET_PREFIX, THUMB_PREFIX } from "./asset-prefix.js";
import type { PublishOptions } from "./site.js";
import { thumbFileName } from "./thumb-name.js";

/** A disk takes 255 bytes, and Chrome puts `.crswap` behind a name until the file is complete. The poster of a film has
 *  `.jpg` too (`thumbFileName`); `_files`, for tiles, is shorter than `.crswap`. Not one byte less: a folder can have each name that could be
 *  written, and a picture with another name would lie there twice. */
const MOST = 255 - ".crswap".length;

/** The same name for the same name, always: a later save must find the file. The number tells apart two that begin the same. */
export function nameForDisk(stored: string): string {
  if (stored.length * 3 < MOST || new TextEncoder().encode(thumbFileName(stored)).length <= MOST) return stored;
  let sum = 5381;
  for (let i = 0; i < stored.length; i++) sum = (Math.imul(sum, 33) ^ stored.charCodeAt(i)) >>> 0;
  return `${stored.slice(0, 120).replace(/[^\w.-]/g, "_")}-${sum.toString(36)}${/\.[a-z0-9]{1,10}$/i.exec(stored)?.[0] ?? ""}`;
}

const refForDisk = (ref: string): string => {
  const at = [ASSET_PREFIX, THUMB_PREFIX].find((p) => ref.startsWith(p));
  return at === undefined ? ref : at + nameForDisk(ref.slice(at.length));
};
const itemForDisk = (o: AObject): AObject => ({
  ...o, source: refForDisk(o.source), ...(o.thumbnail !== undefined ? { thumbnail: refForDisk(o.thumbnail) } : {}), ...(o.originalName !== undefined ? { originalName: nameForDisk(o.originalName) } : {}),
});
/** The library with these names. The caller gives them to the files. */
export const libraryForDisk = (library: Library): Library => ({
  ...library, exhibits: library.exhibits.map((e) => ({ ...e, objects: e.objects.map(itemForDisk) })),
});

/** What `publishLibrary` gets for the author's own copy, which has the stored names. The store is still asked by its own. */
export function forDisk(library: Library, opts: PublishOptions): [Library, PublishOptions] {
  const own = new Map<string, string>(), items = new Map<string, AObject>();
  for (const { slug, objects } of library.exhibits) for (const o of objects) {
    const names = [o.source.startsWith(ASSET_PREFIX) ? o.source.slice(ASSET_PREFIX.length) : "", o.originalName ?? ""].filter((name) => nameForDisk(name) !== name);
    for (const name of names) own.set(nameForDisk(name), name);
    if (names.length > 0) items.set(`${slug}/${o.id}`, o);
  }
  const { removedObjects, getAsset, getThumbnail, getOriginal, thumbnailNames, tileObject } = opts, stored = (name: string) => own.get(name) ?? name;
  const removed = removedObjects?.map(({ assetName, originalName, ...r }) => ({ ...r, ...(assetName !== undefined ? { assetName: nameForDisk(assetName) } : {}), ...(originalName !== undefined ? { originalName: nameForDisk(originalName) } : {}) }));
  const known: PublishOptions = { ...opts, saved: true, ...(removed ? { removedObjects: removed } : {}) };
  if (own.size === 0) return [library, known];
  const itemOf = (slug: string, o: AObject) => items.get(`${slug}/${o.id}`) ?? o;
  return [libraryForDisk(library), {
    ...known,
    ...(getAsset ? { getAsset: async (slug, name, o) => {
      const got = await getAsset(slug, stored(name), itemOf(slug, o));
      return got && "object" in got ? { ...got, object: itemForDisk(got.object) } : got;
    } } : {}),
    ...(getThumbnail ? { getThumbnail: (slug, name) => getThumbnail(slug, stored(name)) } : {}),
    ...(getOriginal ? { getOriginal: (slug, name) => getOriginal(slug, stored(name)) } : {}),
    ...(thumbnailNames ? { thumbnailNames: async (slug) => new Set([...await thumbnailNames(slug)].map(nameForDisk)) } : {}),
    ...(tileObject ? { tileObject: (slug, name, bytes, o) => tileObject(slug, stored(name), bytes, itemOf(slug, o)) } : {}),
  } satisfies PublishOptions];
}
