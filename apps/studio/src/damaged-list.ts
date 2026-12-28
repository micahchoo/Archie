// The start found no list of exhibits that it can read. What is still there, what the person can do, and what a start
// does with their answer. Loaded only then. StartupFailure.svelte shows it.
import { isBundledExample, isNotFound, type FsDirectory } from "@render/core";
import { loadLastBinding } from "./binding.js";
import { endLink, type ListChoice } from "./library-boot.js";
import { openLibraryId } from "./open-library.js";
import { parkedOverDamaged } from "./parked-library.js";
import { residentProjectDir } from "./resident-store.js";
import { mayPersist } from "./save-queue.svelte.js";
import { LAST_LIST, PENDING_FILE, holds, holdsWorkIn, isBlank, listIn, parses, readLibraryBytes, setAside, writeLibraryText, type DamagedListError, type LibraryMeta } from "./store.js";
import { isTauri } from "./tauri-fs.js";

export interface DamagedList {
  /** It is enough by itself: the screen can fail to load. */
  message: string;
  /** What the damaged file holds. Null: there is no file. */
  bytes: ArrayBuffer | null;
  /** False in a tab that may not write. */
  mayStartNew: boolean;
  /** The folder or file that the library was saved to. It has a list of its own. */
  savedTo: { kind: "folder" | "file"; name: string } | null;
  best: BestList | null;
  /** Why the start could not do what the person asked for. */
  problem?: string;
}
/** The newest good list there is. */
export interface BestList {
  from: Exclude<ListChoice, "new">;
  /** Null: an older Archie did not say. */
  at: number | null;
  /** The titles of the person's exhibits in it. */
  exhibits: string[];
  items: number;
  /** The addresses of exhibits that have something stored and are not in it. */
  absent: string[];
}

/** The folder or file that the stored library is linked to. */
function linkOfLibrary(): DamagedList["savedTo"] {
  const { kind, name, library } = loadLastBinding();
  return kind !== "unbound" && name !== undefined && (library ?? null) === openLibraryId() ? { kind, name } : null;
}

/** Is work of a person stored beside the list? An example leaves none. */
async function holdsWork(project: FsDirectory): Promise<boolean> {
  for (const name of ["exhibits", "annotations", "structure"]) if (await holdsWorkIn(project, name)) return true;
  // The words are those that a field held when the page crashed. The list was only kept with an exhibit of the person's.
  for (const name of ["typing.json", LAST_LIST]) if (await holds(project, name)) return true;
  return holdsPending(project);
}
/** Unreadable counts as a note. */
async function holdsPending(project: FsDirectory): Promise<boolean> {
  try {
    const text = new TextDecoder().decode(await (await project.getFile(PENDING_FILE)).readable());
    return !isBlank(text) && (!parses(text) || Object.values((JSON.parse(text) ?? {}) as object).some((notes: unknown) => !Array.isArray(notes) || notes.length > 0));
  } catch (e) {
    if (isNotFound(e)) return false;
    throw e;
  }
}

const own = (library: LibraryMeta) => library.exhibits.filter((e) => !isBundledExample(e));
type Found = Pick<BestList, "from" | "at"> & { text: string; library: LibraryMeta };
/** The parked one first: a page left it when it closed, so it is newer than what its own start had. */
async function findBest(project: FsDirectory): Promise<Found | null> {
  const parked = parkedOverDamaged();
  if (parked && own(parked.library).length > 0) return { from: "parked", at: parked.at ?? null, text: JSON.stringify(parked.library, null, 2), library: parked.library };
  try {
    const file = await (await project.getFile(LAST_LIST)).getFile(), text = await file.text(), library = listIn(text);
    return library && { from: "last", at: file.lastModified, text, library };
  } catch (e) {
    if (!isNotFound(e)) console.warn("[store] the last good list could not be read", e);
    return null;
  }
}
async function describe(project: FsDirectory, { from, at, library }: Found): Promise<BestList> {
  const absent: string[] = [], listed = new Set(library.exhibits.map((e) => e.slug));
  try {
    const exhibits = await project.getDirectory("exhibits");
    for await (const { name, kind } of exhibits.entries()) if (kind === "directory" && !listed.has(name) && await holdsWorkIn(exhibits, name)) absent.push(name);
  } catch (e) { if (!isNotFound(e)) throw e; }
  const mine = own(library);
  return { from, at, exhibits: mine.map((e) => e.title), items: mine.reduce((sum, e) => sum + (e.objects?.length ?? 0), 0), absent: absent.sort() };
}

/** What the start does now: show this and stop, begin as at a first visit ("new"), or read the list again ("open"),
 *  because it is the good one now. It writes nothing before the person has answered. */
export async function settle({ bytes, canBeFirstVisit }: DamagedListError, wanted: string | null): Promise<DamagedList | "new" | "open"> {
  const project = (await residentProjectDir())!, savedTo = linkOfLibrary();
  if (canBeFirstVisit && !savedTo && !(await holdsWork(project))) return "new";
  const mayStartNew = mayPersist(), found = mayStartNew ? await findBest(project) : null;
  const damaged: DamagedList = {
    message: `Archie can't ${bytes ? "read" : "find"} your list of exhibits, so it did not open your library. Nothing was changed. Your pictures and notes are most likely still stored ${isTauri() ? "in the library folder on this computer. Do not delete that folder." : "in this browser. Do not clear the data of this site or this browser, because that deletes them."}`,
    bytes, mayStartNew, savedTo, best: found && await describe(project, found),
  };
  const opens = found !== null && wanted === found.from;
  if (!mayStartNew || !(opens || wanted === "new")) return damaged;
  try {
    // What is left of the damaged list stays. With no list there is an empty copy: it says that the stored media can be
    // of an exhibit that no list names (unused-media.ts).
    await setAside(project, "library.json", (await readLibraryBytes(project)) ?? new ArrayBuffer(0));
    if (!opens) return "new";
    endLink(); // before the list: the copy there can be newer than this one, and autosave would write over it
    await writeLibraryText(project, found.text);
    // It is older than a parked list, so it can name what the person deleted since.
    if (found.from === "parked") await project.remove(LAST_LIST).catch(() => {});
    return "open";
  } catch (e) {
    console.error("[store] the damaged list could not be replaced", e);
    return { ...damaged, problem: `Archie did not ${opens ? "open that list" : "start a new list"}, because it could not store it. Free some space on this device, then try again.` };
  }
}
