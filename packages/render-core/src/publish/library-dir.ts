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
    if (await project.getFile("library.json").then(() => true, () => false)) return here;
    throw new Error(`${ID_SCHEME_MARKER_FILE} is damaged, so the library cannot be found`);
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
