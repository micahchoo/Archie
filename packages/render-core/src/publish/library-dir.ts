// Which directory holds Studio's working library.
//
// Opening another library must not mix it with the present one, also when the page dies in the middle.
// So Studio writes the incoming library whole into a new directory, `lib-<id>`, and then writes one small
// file, `id-scheme.json`, that names it. That write is the change-over: before it the old library is the
// whole truth, after it the new one is. ADR-0027 has the reasons.
//
// The file is the old object-id marker. Studio already refuses a store whose number there is higher than
// it knows, so an older version refuses this layout in the same write, and does not show an empty library.
// Inside `lib-<id>` the marker keeps its old meaning, and the layout is the one that was always there.
import { isNotFound, type FsDirectory } from "../fs/seam.js";
import { writeJson } from "../spine/page-store.js";
import { NotAnArchieLibraryError } from "./marker.js";

/** The marker file: the object-id scheme of the library beside it, or the directory that holds the library. */
export const ID_SCHEME_MARKER_FILE = "id-scheme.json";
/** The number that says "the library is in the directory `store`". */
const NAMES_A_DIRECTORY = 3;

/** Is this the name of a directory that holds, or was to hold, a whole library? */
export const isLibraryStore = (name: string): boolean => /^lib-[0-9a-z-]+$/i.test(name);

/** Refuses a library that this version is too old for. */
export const newerArchie = () => new NotAnArchieLibraryError(
  "A newer version of Archie saved this library, so this version did not open it. Nothing was changed. Update Archie, or reload the page.",
);

/** A library was stored here, and it cannot be found. `stores` are the directories that hold a whole one. Never "no library yet": the next save would then store
 *  an empty one, and the clean-up would remove the real one. */
export class LostLibraryError extends Error {
  override name = "LostLibraryError";
  constructor(stores: readonly string[]) {
    super(stores.length > 0
      ? `Archie can't tell which stored library is yours, because the file that names it is damaged or gone. Your work is still there (in ${stores.map((s) => `"${s}"`).join(", ")}). Archie did not open it, and nothing was changed.`
      : "Archie can't find your library where it was stored. Archie did not start a new one, and nothing was changed.");
  }
}

/** Does `dir` hold a library? Its library.json is written last. An empty one is a first write that never ended. */
export async function holdsLibrary(dir: FsDirectory): Promise<boolean> {
  try {
    return (await (await dir.getFile("library.json")).size()) > 0;
  } catch (e) {
    if (isNotFound(e)) return false;
    throw e;
  }
}

/** The directories in `project` that hold a whole library. */
async function wholeLibraries(project: FsDirectory): Promise<string[]> {
  const names: string[] = [];
  for await (const entry of project.entries()) if (isLibraryStore(entry.name)) names.push(entry.name);
  const whole: string[] = [];
  for (const name of names) if (await holdsLibrary(await project.getDirectory(name))) whole.push(name);
  return whole;
}

/** For a reader that found no library.json: throws unless `project` really has no library yet. */
export async function assertNoLibraryYet(project: FsDirectory): Promise<void> {
  const { store } = await openLibraryDir(project);
  const whole = await wholeLibraries(project);
  if (store !== null || whole.length > 0) throw new LostLibraryError(whole);
}

/**
 * The directory that holds the library of `project`, and its name. A null name means `project` itself: the
 * layout of every library that was not opened over another one.
 *
 * Throws for a library that a newer Archie stored, and when the answer cannot be had. A guess would show an
 * empty library, and the next save would make that true.
 */
export async function openLibraryDir(project: FsDirectory): Promise<{ dir: FsDirectory; store: string | null }> {
  const here = { dir: project, store: null };
  let text: string;
  try {
    text = new TextDecoder().decode(await (await project.getFile(ID_SCHEME_MARKER_FILE)).readable());
  } catch (e) {
    if (isNotFound(e)) return here;
    throw e;
  }
  if (text === "") return here; // the first write of the marker never ended
  let marker: { idScheme?: unknown; store?: unknown } | null;
  try {
    marker = JSON.parse(text) as typeof marker;
  } catch {
    // Damaged. A library that is here can still be opened: the id migration writes the marker again.
    if (await holdsLibrary(project)) return here;
    throw new LostLibraryError(await wholeLibraries(project));
  }
  if (typeof marker?.idScheme !== "number" || marker.idScheme < NAMES_A_DIRECTORY) return here;
  const { idScheme, store } = marker;
  if (idScheme > NAMES_A_DIRECTORY || typeof store !== "string" || !isLibraryStore(store)) throw newerArchie();
  try {
    return { dir: await project.getDirectory(store), store };
  } catch (e) {
    if (isNotFound(e)) throw new Error(`The directory "${store}", which holds this library, is missing`); // not absence: a library was here
    throw e;
  }
}

/** Make the library in the directory `store` the library of `project`. This one write is the change-over. */
export async function pointToLibrary(project: FsDirectory, store: string): Promise<void> {
  await writeJson(project, ID_SCHEME_MARKER_FILE, { idScheme: NAMES_A_DIRECTORY, store });
}
