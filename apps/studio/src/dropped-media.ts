// The desktop app's proof that a media file is Archie's own. Its library is a folder, where a person or a sync tool can put
// files too, and a name can look like ours. So a file counts as left over only when an item of this library named it once,
// and it still has the size that it had when the last item let it go. That is written down at that moment.
//
// What was let go in this visit is no left-over yet: Undo can bring it back. At the next start there is no such Undo.
// A file that went before this list was there stays, and so does one whose line did not reach the disk.
//
// Prior art: storing.ts and archie-files.json (own-files.ts) also remove only what a list of Archie's own names.
import { ASSET_PREFIX, THUMB_PREFIX, isNotFound, type FsDirectory } from "@render/core";
import { readRecord, writeRecord } from "./act-record.js";
import { DROPPED_FILE } from "./asset-store.js";
import { openLibraryId } from "./open-library.js";
import { noEditDir, residentProjectDir } from "./resident-store.js";
import { enqueueSave, mayPersist } from "./save-queue.svelte.js";
import type { LibraryMeta, ObjectMeta } from "./store.js";

interface Dropped { place: string; size: number }
const isDropped = (v: unknown): v is Dropped => typeof (v as Dropped | null)?.place === "string" && typeof (v as Dropped).size === "number";
/** Archie begins each name with the id of an item (object-id.ts). */
export const OURS = /^[0-9A-HJKMNP-TV-Z]{26}-[^/]+$/;

interface Visit { library: string | null; first: LibraryMeta; now: Map<string, readonly ObjectMeta[]>; places: Set<string>; exhibits: Set<string> }
let visit: Visit | null = null;

function placesOf(slug: string, objects: readonly ObjectMeta[]): Set<string> {
  const all = new Set<string>();
  const add = (dir: string, name: string | undefined) => { if (name && OURS.test(name)) all.add(`exhibits/${slug}/${dir}/${name}`); };
  const after = (prefix: string, ref: string | undefined) => (ref?.startsWith(prefix) ? ref.slice(prefix.length) : undefined);
  for (const o of objects) {
    add("assets", after(ASSET_PREFIX, o.source));
    add("assets-thumb", after(THUMB_PREFIX, o.thumbnail));
    add("assets-original", o.provenance?.originalName);
  }
  return all;
}

/** The library as it is on the screen now. Call it at the start, and after each change. */
export function noteItems(meta: LibraryMeta): void {
  const library = openLibraryId(), now = new Map(meta.exhibits.map((e) => [e.slug, e.objects] as const));
  if (visit?.library !== library || !visit) { visit = { library, first: meta, now, places: new Set(), exhibits: new Set() }; return; }
  const gone: string[] = [];
  for (const [slug, objects] of visit.now) {
    const left = now.get(slug);
    if (left === objects) continue;
    if (!left) visit.exhibits.add(slug);
    const stay = placesOf(slug, left ?? []);
    for (const place of placesOf(slug, objects)) if (!stay.has(place)) gone.push(place);
  }
  visit.now = now;
  if (gone.length === 0) return;
  for (const place of gone) visit.places.add(place);
  void change(async (list, project) => {
    for (const place of gone) {
      const size = await sizeOf(project, place);
      if (size === null) list.delete(place); else list.set(place, size);
    }
  });
}

/** Null: it is not there. */
export async function sizeOf(project: FsDirectory, place: string): Promise<number | null> {
  const dirs = place.split("/"), name = dirs.pop()!;
  try {
    let dir = project;
    for (const part of dirs) dir = await dir.getDirectory(part);
    return await (await dir.getFile(name)).size();
  } catch (e) { if (isNotFound(e)) return null; throw e; }
}

/** A torn list proves nothing. */
async function read(project: FsDirectory): Promise<Map<string, number>> {
  const all = await readRecord<unknown>(project, DROPPED_FILE);
  return new Map(Array.isArray(all) ? all.filter(isDropped).map(({ place, size }) => [place, size]) : []);
}
function change(by: (list: Map<string, number>, project: FsDirectory) => Promise<void>): Promise<boolean> {
  const library = openLibraryId();
  if (!mayPersist()) return Promise.resolve(false);
  return enqueueSave("dropped-media", "The list of files that nothing uses", async () => {
    const project = await residentProjectDir();
    if (!project || openLibraryId() !== library) return;
    const list = await read(project);
    await by(list, project);
    await writeRecord(noEditDir(project), DROPPED_FILE, list.size > 0 ? [...list].map(([place, size]) => ({ place, size })) : null);
  }, { told: true });
}

/** The files that this library let go in an earlier visit, with their sizes. Not one that Undo can need now, and none of an
 *  exhibit that went in this visit: its notes come back with it, and they can show any file of it. */
export async function droppedBefore(project: FsDirectory): Promise<Map<string, number>> {
  const list = await read(project);
  if (!visit || visit.library !== openLibraryId()) return new Map(); // what this visit let go is not known
  for (const place of list.keys()) if (visit.places.has(place) || visit.exhibits.has(place.split("/")[1]!)) list.delete(place);
  return list;
}
/** The library as this visit found it. Undo can bring its texts back. */
export const atStart = (): LibraryMeta | null => visit?.first ?? null;

export function forgetDropped(places: readonly string[]): Promise<boolean> {
  return change(async (list) => { for (const place of places) list.delete(place); });
}
