// Studio's library in the desktop app: a folder of the computer, not the web view's own storage. studio-library.ts
// imports this file only there, so no visitor of a website downloads it.
import { ASSET_PREFIX, PUBLISH_CONCURRENCY, loadWorkingLibrary, mapLimit, thumbMime, type AObject, type FsDirectory, type WorkingLibrary } from "@render/core";
import { defaultLibraryToRead } from "@render/core/desktop";

/** An image without a thumbnail is small as a rule, and is then its own thumbnail. One over this size is not copied
 *  into memory for a list; it still opens. */
const LARGEST_COPY = 4 * 1024 * 1024;

/** The copies in memory, by file. The reader looks at the library again each time that the window comes to the
 *  front, and an unchanged file keeps its address. They go with the page. */
const copies = new Map<string, { of: string; url: string }>();

/** A small picture for the lists, as a copy: the reader's lists draw no `asset:` address (resource-policy.ts). */
async function copyOf(key: string, file: File, name: string): Promise<string> {
  const of = `${file.size} ${file.lastModified}`;
  const known = copies.get(key);
  if (known?.of === of) return known.url;
  const url = URL.createObjectURL(new Blob([await file.arrayBuffer()], { type: thumbMime(name) }));
  // The manifest reader knows a thumbnail by this part of its address (`objectsFromManifest`). A browser drops it.
  const marked = `${url}#/assets-thumb/${encodeURIComponent(name)}`;
  copies.set(key, { of, url: marked });
  return marked;
}

/** The folder of that library. */
export const desktopFolder = async (): Promise<FsDirectory> => (await defaultLibraryToRead()).root();

/** Studio's library, read only. A full-size image or a recording gets the address at which the web view reads it from
 *  the disk: a `File` made from a native path is empty inside a blob: URL (fs/lazy-file.ts), and a copy of each would
 *  read the whole library into memory. */
export async function readDesktopLibrary(): Promise<WorkingLibrary | null> {
  const working = await loadWorkingLibrary(await defaultLibraryToRead(), { projectAtRoot: true });
  if (!working) return null;
  const small = async (slug: string, object: AObject, name: string): Promise<string | undefined> => {
    const key = `${working.store}/${slug}/${name}`;
    const baked = object.thumbnail === undefined ? null : await working.getThumbnail(slug, name);
    if (baked) return copyOf(`${key} thumbnail`, baked, name);
    if ((object.mediaType ?? "image") !== "image") return undefined;
    const itself = await working.getAsset(slug, name);
    return itself && itself.size <= LARGEST_COPY ? copyOf(key, itself, name) : undefined;
  };
  const onDisk = async (slug: string, object: AObject): Promise<AObject> => {
    if (!object.source.startsWith(ASSET_PREFIX)) return object;
    const name = object.source.slice(ASSET_PREFIX.length);
    const source = await working.assetUrl(slug, name);
    if (source === null) return object; // the file is gone: the projection reports it, as in a browser
    const { thumbnail: _stored, ...rest } = object;
    const thumbnail = await small(slug, object, name);
    return { ...rest, source, ...(thumbnail === undefined ? {} : { thumbnail }) };
  };
  const exhibits = [];
  for (const exhibit of working.library.exhibits) {
    exhibits.push({ ...exhibit, objects: await mapLimit(exhibit.objects, PUBLISH_CONCURRENCY, (o) => onDisk(exhibit.slug, o)) });
  }
  return { ...working, library: { ...working.library, exhibits } };
}
