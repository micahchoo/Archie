// Where in a chosen folder a library or a site goes, and what a folder holds that is no library itself. People
// choose the folder that they know, such as Documents. Archie writes `index.html`, `collection.json` and a
// directory for each exhibit, so it writes straight into a folder only when that is empty or has this library
// already. Works on the Filesystem seam, so the browser and the desktop app have the same rule.
import { classifyArchieMarker, isNotFound, type ArchieMarker, type Filesystem, type FsDirectory, type Library } from "@render/core";
import { holdsSavedLibrary, isWebsite } from "./mirror-stamp.js";

/** What the writer needs a place for: the working library, a site made from it, or a site of one exhibit (`part`). */
export type PlaceFor = "library" | "site" | "part";

const UNSEEN = /^(\..*|thumbs\.db|desktop\.ini)$/i; // the system's own files, and .git: Archie writes over none of them
const same = (name: string): string => name.normalize("NFC").toLowerCase(); // as most disks compare names

/** False only when it is not there: a disk that did not answer must not read as a free place. */
const has = (found: Promise<unknown>): Promise<boolean> => found.then(() => true, (e: unknown) => { if (isNotFound(e)) return false; throw e; });

async function json<T>(dir: FsDirectory, name: string): Promise<T | null> {
  try { return JSON.parse(new TextDecoder().decode(await (await dir.getFile(name)).readable())) as T; } catch { return null; }
}
const versionOf = async (dir: FsDirectory) => classifyArchieMarker(await json<ArchieMarker>(dir, "archie.json")).kind;
async function isLibrary(dir: FsDirectory): Promise<boolean> {
  const kind = await versionOf(dir);
  return kind === "current" || kind === "older-migratable";
}
const OF_ONE_LIBRARY = /^[0-9A-HJKMNP-TV-Z]{26}$/;
/** Is this tree a copy of `library`? It has an item of it, and one of two proofs. The tree has the mark of the library
 *  (library-mark.ts). Or the id of that item is random, so no other library made it (ADR-0026): this is also true on another
 *  computer. An id such as `ex-voynich.o1` is no proof, because everybody who kept that example has it. */
async function isCopyOf(dir: FsDirectory, library: Library, mark: string | undefined): Promise<boolean> {
  if (!(await isLibrary(dir))) return false;
  const isMarked = mark !== undefined && (await json<ArchieMarker>(dir, "archie.json"))?.library === mark;
  return sharesItem(dir, library, (id) => isMarked || OF_ONE_LIBRARY.test(id));
}
/** Would a site of one exhibit take others away here? It then never goes over this tree, whoever made it. */
async function holdsMore(dir: FsDirectory, { exhibits }: Library): Promise<boolean> {
  const there = (await json<{ exhibits?: unknown[] }>(dir, "exhibits.json"))?.exhibits;
  return Array.isArray(there) && there.length > exhibits.length;
}
/** An item's id is the name of a directory here. */
async function sharesItem(dir: FsDirectory, library: Library, counts: (id: string) => boolean): Promise<boolean> {
  const exhibits = (await json<{ exhibits?: ({ slug?: unknown } | null)[] }>(dir, "exhibits.json"))?.exhibits;
  if (Array.isArray(exhibits) && exhibits.length === 0) return true; // nothing in it to lose
  for (const { slug, objects } of library.exhibits) {
    const items = await dir.getDirectory(slug).then((d) => d.getDirectory("canvas")).catch(() => null);
    if (items) for (const { id } of objects) if (counts(id) && await items.getDirectory(id).then(() => true, () => false)) return true;
  }
  // Each exhibit can have another address since (ADR-0031), and the items are still in the folder of the old one.
  const ids = new Set<string>(library.exhibits.flatMap((e) => e.objects.map((o) => o.id)).filter(counts));
  for (const slug of Array.isArray(exhibits) ? exhibits.map((e) => e?.slug) : []) {
    const items = typeof slug === "string" ? await dir.getDirectory(slug).then((d) => d.getDirectory("canvas")).catch(() => null) : null;
    if (items) for await (const { name, kind } of items.entries()) if (kind === "directory" && ids.has(name)) return true;
  }
  return false;
}

/** The library's title as the name of a folder on any system. */
export function folderNameFor(title: string): string {
  const name = title.replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/^[. ]+|[. ]+$/g, "");
  return /^(con|prn|aux|nul|com\d|lpt\d)?$/i.test(name) ? "Archie Library" : name;
}

/** The chosen folder must not take this, and the message says why. */
export class WrongFolderError extends Error {}

/** The folders in `root` with this name, also with a number after it, by number. One of them can be missing: people delete. */
async function numbered(root: FsDirectory, base: string): Promise<{ name: string; dir: FsDirectory }[]> {
  const found: { n: number; name: string }[] = [], start = same(base);
  for await (const { name, kind } of root.entries()) {
    const rest = same(name).startsWith(start) ? same(name).slice(start.length) : null;
    if (kind === "directory" && rest !== null && /^( [1-9]\d*)?$/.test(rest)) found.push({ n: Number(rest || 1), name });
  }
  found.sort((a, b) => a.n - b.n);
  const open = await Promise.all(found.map(async ({ name }) => ({ name, dir: await root.getDirectory(name).catch(() => null) })));
  return open.flatMap(({ name, dir }) => (dir ? [{ name, dir }] : []));
}

/** The name of the folder to make, or to use again, inside `fs`. Null = write into `fs` itself.
 *  A website and a saved library never share a folder (ADR-0028): a save there would put earlier versions and
 *  deleted notes online, and a website would take them out of the save. `folder` is its name, for the message. */
export async function placeInside(fs: Filesystem, library: Library, as: PlaceFor, folder = "", mark?: string): Promise<string | null> {
  const root = await fs.root();
  // Also not in a folder inside the website, which goes online with it.
  if (as === "library" && await isWebsite(fs) && await isLibrary(root)) {
    throw new WrongFolderError(`Nothing was saved. “${folder}” is a website that Archie made, and a saved library holds earlier versions and deleted notes too. Choose another folder for your library.`);
  }
  if (as === "part" && await isLibrary(root) && await holdsMore(root, library)) {
    throw new WrongFolderError(`Nothing was written. “${folder}” is a website with more exhibits, and this one exhibit would take their place. Choose another folder.`);
  }
  const taken = new Set<string>();
  for await (const { name } of root.entries()) if (!UNSEEN.test(name)) taken.add(same(name));
  if (taken.size === 0) return null;
  if (await isCopyOf(root, library, mark)) {
    const saved = as === "library" ? "no" : await holdsSavedLibrary(fs);
    if (saved === "no") return null;
    throw new WrongFolderError(saved === "yes"
      ? `Nothing was written. “${folder}” holds a saved Archie library, and the website would replace it. Choose another folder for the website.`
      : `Nothing was written. “${folder}” has a website from an older Archie, and it may hold your saved library too, with its earlier versions. Choose an empty folder for the website.`);
  }
  if (await versionOf(root) === "newer") return null; // the writer refuses it, and says to update Archie
  const base = folderNameFor(library.title ?? "") + (as === "library" ? "" : " website");
  // A site is made again and again, and each time replaces the last one. The working library has this name too when its
  // title ends so, and an older website can lie over a save. In doubt the site gets another folder.
  if (as !== "library") for (const { name, dir } of await numbered(root, base)) {
    if (as === "part" && await holdsMore(dir, library)) continue;
    if (await isCopyOf(dir, library, mark) && await holdsSavedLibrary({ root: async () => dir }) === "no") return name;
  }
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base} ${n}`;
    if (!taken.has(same(name))) return name;
  }
}

/** A website that an older Archie made of `library`, in `fs`. It keeps its folder and gets no update, so what the author
 *  deleted since is still in it. Null = none. */
export async function olderSiteIn(fs: Filesystem, library: Library, mark?: string): Promise<string | null> {
  for (const { name, dir } of await numbered(await fs.root(), `${folderNameFor(library.title ?? "")} website`)) {
    if (await isCopyOf(dir, library, mark) && await holdsSavedLibrary({ root: async () => dir }) === "unsure") return name;
  }
  return null;
}

/** A website with items of this library that nothing proves to be this library's. `name`: of the folder, null = the chosen one. */
export interface LikeSite {
  name: string | null;
  /** The items that are hidden now, and that it still shows. */
  hidden: string[];
  /** It is a website and nothing else, so the new one can take its place when the person says that it is theirs. */
  canReplace: boolean;
}
/** Such websites in the chosen folder: that folder itself, and those that `placeInside` would name. One can be the person's own,
 *  from an Archie that wrote no mark or from a browser that forgot it, and then it still shows what they hid or deleted since. `isPart`: for a site of one exhibit. */
export async function likeSitesIn(fs: Filesystem, library: Library, mark?: string, isPart = false): Promise<LikeSite[]> {
  const root = await fs.root(), found: LikeSite[] = [];
  for (const { name, dir } of [{ name: null, dir: root }, ...await numbered(root, `${folderNameFor(library.title ?? "")} website`)]) {
    const there: Filesystem = { root: async () => dir };
    if (isPart && await holdsMore(dir, library)) continue;
    if (!(await isWebsite(there)) || !(await isLibrary(dir)) || await isCopyOf(dir, library, mark) || !(await sharesItem(dir, library, () => true))) continue;
    const hidden: string[] = [];
    for (const { slug, objects } of library.exhibits) for (const { id, label, hidden: isHidden } of objects) {
      if (isHidden && await dir.getDirectory(slug).then((d) => d.getDirectory("canvas")).then((d) => d.getDirectory(id)).then(() => true, () => false)) hidden.push(label);
    }
    found.push({ name, hidden, canReplace: await holdsSavedLibrary(there) === "no" });
  }
  return found;
}

/** What can be opened in a folder that is no library itself. A lone zip with a name of its own can be one too. */
export async function librariesInside(fs: Filesystem): Promise<{ folders: string[]; files: string[] }> {
  const root = await fs.root();
  const folders: string[] = [], files: string[] = [];
  let all = 0;
  for await (const { name, kind } of root.entries()) {
    if (UNSEEN.test(name)) continue;
    all++;
    if (kind === "file") files.push(name);
    else if (await root.getDirectory(name).then(isLibrary, () => false)) folders.push(name);
  }
  return { folders: folders.sort(), files: (all === 1 ? zips(files) : libraryFiles(files)).sort() };
}

export const zips = (names: readonly string[]): string[] => names.filter((n) => /\.zip$/i.test(n));
/** Those with Archie's own ending. A browser puts a number in the name of a second download. */
export const libraryFiles = (names: readonly string[]): string[] => zips(names).filter((n) => /\.archie\b.*\.zip$/i.test(n));

export const severalLibraries = (where: string, names: readonly string[]): string =>
  `There is more than one library in ${where}: ${names.map((n) => `“${n}”`).join(", ")}. Open one of them.`;
