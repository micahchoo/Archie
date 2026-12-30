// The files that Archie is about to store, before the library names them. An import and a turn of a picture store the file
// first and the item after it, so that no item names a file that is not there. A page that dies between the two leaves a
// file that nothing shows and nobody misses. So one small file says which ones come, and the next start removes those that
// no item got. It removes nothing else: what a person deleted, or put in the folder, is not on the list.
//
// It also says which import they are of, and how many are to come: only the page knows that, so the next one could not say
// that an exhibit is not complete (stopped-imports.ts). In the same file, so it is on the disk before the first of them.
//
// Prior art: a join lists its media before it copies them (JOIN_MEDIA_FILE in stopped-join.ts).
import { isNotFound } from "@render/core";
import { readRecord, writeRecord } from "./act-record.js";
import { STORING_FILE } from "./asset-store.js";
import { openLibraryId } from "./open-library.js";
export { removeHalfCopies } from "./half-copies.js"; // one part to load, and not two
import { otherTabs } from "./open-tabs.js";
import { residentProjectDir } from "./resident-store.js";
import { enqueueSave, holdSaves, mayPersist } from "./save-queue.svelte.js";
import { removeOwnMedia, type ObjectMeta } from "./store.js";
import { isTauri } from "./tauri-fs.js";
import { isInTheMiddle } from "./turns-on-demand.js";

/** The files of one picture or recording, as its item will name them. */
export interface Files { source: string; thumbnail?: string | undefined; provenance?: { originalName: string } | undefined }
interface Coming extends Files { slug: string; id: string }
export type Import = { total: number } & (
  /** One exhibit for each folder or manifest. `name`: the folder that the person chose. `files`: how many the last of
   *  them gets. From a manifest an exhibit comes with all its items, so there it says nothing. */
  | { slugs: string[]; name?: string; files?: number }
  /** Items into one exhibit, which had `before` of them. */
  | { slug: string; before: number });
interface Running { import: Import }
const isComing = (v: unknown): v is Coming => ["slug", "id", "source"].every((key) => typeof (v as Record<string, unknown> | null)?.[key] === "string");

const isRunning = (v: unknown): v is Running => {
  const it = (v as Partial<Running> | null)?.import as { total?: unknown; slugs?: unknown; slug?: unknown } | undefined;
  return typeof it?.total === "number" && (Array.isArray(it.slugs) || typeof it.slug === "string");
};

/** Remove the files of `gone` that `meta` and `text` do not name. */
export async function removeUnnamed(slug: string, id: string, gone: readonly Files[], meta: unknown, text: string): Promise<void> {
  const all = JSON.stringify(meta) + text, isNamed = (what: string | undefined) => what === undefined || all.includes(what);
  // By place, because the picture that was turned first and its kept file have the same name.
  const objects = gone.map(({ source, thumbnail, provenance }) => ({
    id, label: "", source: isNamed(source) ? "" : source, ...(isNamed(thumbnail) ? {} : { thumbnail }),
    ...(isNamed(provenance && `"originalName":${JSON.stringify(provenance.originalName)}`) ? {} : { provenance }),
  }) as ObjectMeta);
  await removeOwnMedia([{ id: "", slug, title: "", objects }]);
}

/** Of the open library. `left` is of an earlier page. */
let list: { library: string | null; left: Promise<{ files: Coming[]; imports: Running[] }>; now: Set<Coming | Running> } | null = null;
function listHere() {
  const library = openLibraryId();
  if (list?.library === library) return list;
  const left = residentProjectDir(false).then((project) => project && readRecord<unknown>(project, STORING_FILE), (e: unknown) => { if (isNotFound(e)) return null; throw e; })
    .then((all) => ({ files: Array.isArray(all) ? all.filter(isComing) : [], imports: Array.isArray(all) ? all.filter(isRunning) : [] })); // one that is torn was the first one, and no file came after it
  left.catch(() => { list = null; });
  return (list = { library, left, now: new Set() });
}
let waits: Promise<boolean> | null = null;
function store(): Promise<boolean> {
  if (!mayPersist()) return Promise.resolve(false);
  return waits ??= enqueueSave("storing", "The list of new files", async () => {
    waits = null; // what comes from here on is not in this write
    const { left, now } = listHere(), { files, imports } = await left, all = [...imports, ...files, ...now], project = await residentProjectDir();
    if (project) await writeRecord(project, STORING_FILE, all.length > 0 ? all : null);
  }, { told: true });
}

/** Call this before the first of these files is stored. When the list cannot be written, the file comes all the same: a
 *  device that is full takes neither. Call the result when the library is stored with the item, or the files are gone. */
export async function willStore(slug: string, id: string, { source, thumbnail, provenance }: Files): Promise<() => void> {
  const { now } = listHere(), coming: Coming = { slug, id, source, ...(thumbnail ? { thumbnail } : {}), ...(provenance ? { provenance: { originalName: provenance.originalName } } : {}) };
  now.add(coming);
  await store();
  return () => { if (now.delete(coming) && list?.now === now) void store(); };
}

/** An import begins. Before each exhibit that it makes, `now` stores what it is about by then. Not for one that has ended. */
export function noteImport(about: Import): { now: (about: Import) => Promise<boolean>; end: () => void } {
  const { now } = listHere(), running: Running = { import: about };
  now.add(running);
  void store();
  return {
    now: (is) => { running.import = is; return store(); },
    end: () => { if (now.delete(running) && list?.now === now) void store(); },
  };
}
/** The imports of an earlier page that did not end, each once. For the tab that may write. */
export async function takeStoppedImports(): Promise<Import[]> {
  const { imports } = await listHere().left, taken = imports.splice(0);
  if (taken.length > 0) void store();
  return taken.map((it) => it.import);
}

/** The imports that the tab which may write runs now. It reads the file each time, because that tab changes it. */
export async function importsElsewhere(): Promise<Import[]> {
  const project = await residentProjectDir(false), all = project && await readRecord<unknown>(project, STORING_FILE);
  return Array.isArray(all) ? all.filter(isRunning).map((it) => it.import) : [];
}

/** After a start, in the tab that may write: remove what an earlier page stored and no item got. `library` is what is on
 *  the screen, which can be newer than the store. */
export async function clearStopped(library: () => unknown): Promise<void> {
  if (!mayPersist()) return;
  const here = listHere(), { files: left } = await here.left;
  if (left.length === 0 || await isInTheMiddle()) return;
  // Another tab can be storing these files now, also after it lost the role. The desktop app has one window.
  const others = await otherTabs();
  if (others === "some" || (others === "unknown" && !isTauri())) return;
  for (const it of [...left]) {
    // In the queue of the files of this exhibit: a turn that begins now can need the first file of an earlier one.
    const isDone = await enqueueSave(`assets:${it.slug}`, "Media", () => holdSaves(["pending-notes"], async () => {
      if (openLibraryId() !== here.library) throw new Error("another library is open");
      await removeUnnamed(it.slug, it.id, [it], library(), JSON.stringify([...here.now]));
    }), { told: true });
    if (isDone) left.splice(left.indexOf(it), 1);
  }
  await store();
}
