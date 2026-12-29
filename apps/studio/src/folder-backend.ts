// Folder-binding platform backend — a folder-bound Project behind the Filesystem seam, across the
// two desktop capabilities: Chromium File System Access (browser) and Tauri native fs (desktop).
// Each picker returns a FolderBinding (the seam `fs` + a display name + an opaque reopen key), so
// the binding store and publish flows speak ONE currency (Filesystem) regardless of platform.
//
// Browser (FSA): uuid handle-key + the IndexedDB handle store + a permission gesture on reopen.
// Tauri (isTauri(), false in any browser): the reopen key is the absolute path — no IndexedDB, no
// gesture.
// Mirrors the headless-core / app-glue split documented in binding.ts.

import { libraryMark } from "./library-mark.js";
import { FsaFilesystem, type Filesystem, type Library } from "@render/core";
import { supportsFolderPicker, pickFolder } from "./binding.js";
import { putHandle, getHandle, deleteHandle, queryPermission, requestPermission } from "./handles-db.js";
import { isTauri, pickTauriFolder, makeTauriFilesystem } from "./tauri-fs.js";
import { folderNameFromPath } from "./folder-native.js";
import type { LikeSite, PlaceFor } from "./folder-place.js";

/** A folder-bound Project resolved to the Filesystem seam plus its reopen descriptor. */
export interface FolderBinding {
  /** The seam — loadLibrary / publishLibrary consume this, platform-agnostic. */
  fs: Filesystem;
  /** Display name: the folder's basename (the place shows, not the mechanism). */
  name: string;
  /** Reopen key: a uuid into the FSA handle store (browser) or the absolute path (Tauri). */
  key: string;
}

/** Does this platform offer a writable folder sink? Tauri always; else Chromium-class FSA. */
export function folderSinkSupported(): boolean {
  return isTauri() || supportsFolderPicker();
}

/** Prompt for a folder and resolve it to a FolderBinding. Null = cancelled / unsupported. */
export async function pickFolderBinding(): Promise<FolderBinding | null> {
  if (isTauri()) {
    const path = await pickTauriFolder();
    if (!path) return null;
    return { fs: await makeTauriFilesystem(path), name: folderNameFromPath(path) || path, key: path };
  }
  const handle = await pickFolder();
  if (!handle) return null;
  const key = crypto.randomUUID();
  await putHandle(key, handle); // browser: remember the handle for cross-session reopen
  return { fs: new FsaFilesystem(handle), name: handle.name, key };
}

/** A folder inside `parent`, with a reopen key of its own. */
export async function folderIn(parent: FolderBinding, name: string, create = false): Promise<FolderBinding> {
  if (isTauri()) {
    await (await parent.fs.root()).getDirectory(name, { create }); // it also refuses an unsafe name
    const path = `${parent.key.replace(/[/\\]+$/, "")}/${name}`;
    return { fs: await makeTauriFilesystem(path), name, key: path };
  }
  const handle = await (await getHandle(parent.key))!.getDirectoryHandle(name, { create });
  const key = crypto.randomUUID();
  await putHandle(key, handle);
  return { fs: new FsaFilesystem(handle), name: handle.name, key };
}

export type AskLike = (sites: readonly LikeSite[]) => Promise<LikeSite | "new" | null>;

/** Where in the folder that the person chose the library, or its site, goes: in that folder itself, or in one of its
 *  own `inside` it, so that nothing of theirs is written over (folder-place.ts has the rule). `older`: a website beside
 *  it that stays as it was. `like`: websites with the same items that can be of somebody else, and that stay too. `ask`: before a new
 *  folder is made beside one that can be replaced. It gives the one to replace, "new", or null to stop. Throws the reason. */
export async function placeIn(chosen: FolderBinding, library: Library, as: PlaceFor, ask?: AskLike): Promise<(FolderBinding & { inside?: string; older?: string; like?: LikeSite[] }) | null> {
  let name: string | null;
  try {
    const { likeSitesIn, olderSiteIn, placeInside } = await import("./folder-place.js"), mark = libraryMark();
    name = await placeInside(chosen.fs, library, as, chosen.name, mark);
    if (name === null) return chosen;
    const older = as === "library" ? null : await olderSiteIn(chosen.fs, library, mark);
    let like = as === "library" ? [] : await likeSitesIn(chosen.fs, library, mark, as === "part");
    if (ask && like.some((s) => s.canReplace) && !(await (await chosen.fs.root()).getDirectory(name).then(() => true, () => false))) {
      const answer = await ask(like);
      if (answer === null) { void forgetFolderBinding(chosen.key); return null; }
      if (answer !== "new") {
        like = like.filter((s) => s !== answer);
        name = answer.name;
        if (name === null) return { ...chosen, ...(like.length > 0 ? { like } : {}) };
      }
    }
    const own = await folderIn(chosen, name, true);
    void forgetFolderBinding(chosen.key);
    return { ...own, inside: chosen.name, ...(older !== null ? { older } : {}), ...(like.length > 0 ? { like } : {}) };
  } catch (e) {
    if (e instanceof (await import("./folder-place.js")).WrongFolderError) { void forgetFolderBinding(chosen.key); throw e; }
    console.error("No place could be made in the chosen folder", e);
    void forgetFolderBinding(chosen.key);
    throw new Error(`Archie couldn't make a folder in “${chosen.name}”, and nothing was written there. Choose another folder, one where you may save files.`, { cause: e });
  }
}

/** Re-open a remembered folder by its key. Null = lost / no access (browser security). `ask` = prompt for the
 *  access, which needs a click; without it only an access that still holds counts. */
export async function reopenFolderBinding(key: string, name: string, ask: boolean): Promise<FolderBinding | null> {
  if (isTauri()) {
    // The key IS the path; native fs needs no permission gesture (capability scope covers $HOME).
    return { fs: await makeTauriFilesystem(key), name, key };
  }
  const handle = await getHandle(key);
  if (!handle || (await (ask ? requestPermission : queryPermission)(handle)) !== "granted") return null;
  return { fs: new FsaFilesystem(handle), name: handle.name, key };
}

/** Are two remembered folders the same place? In a browser each pick of one folder gets a key of its own. */
export async function isSameFolder(a: string | undefined, b: string | undefined): Promise<boolean> {
  if (!a || !b) return false;
  if (a === b || isTauri()) return a === b;
  const [x, y] = await Promise.all([getHandle(a), getHandle(b)]);
  return !!(x && y && await x.isSameEntry(y));
}

/** Drop a remembered folder's stored handle (browser only; Tauri keeps nothing to forget). */
export async function forgetFolderBinding(key: string): Promise<void> {
  if (!isTauri()) await deleteHandle(key);
}
