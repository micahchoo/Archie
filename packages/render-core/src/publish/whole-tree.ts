// Is a saved library complete, before somebody opens it? A save writes hundreds of files one after the other, and a tool
// that copies a folder to another computer brings them in any order. A tree in between opens too, with new and old parts.
// The proof is what a save leaves for itself (own-files.ts): the second list while it runs, and in the first list the
// size of each file. BagIt validates a copy against its manifest for the same reason (RFC 8493, section 3).
import type { Filesystem } from "../fs/seam.js";
import { isNotFound } from "../fs/seam.js";
import { mapLimit, PUBLISH_CONCURRENCY } from "../concurrency.js";
import type { ArchieMarker } from "./marker.js";
import type { OwnList } from "./own-files.js";
import { NEW_LIST_FILE, OWN_LIST_FILE } from "./own-list-names.js";

type Lists = { text: (path: string) => Promise<string | undefined>; json: <T>(path: string) => Promise<Partial<T> | null | undefined>; needed: (list: Partial<OwnList>) => Promise<string[]> };
async function open(fs: Filesystem): Promise<Lists> {
  const root = await fs.root();
  /** Undefined = not there. */
  const text = async (path: string): Promise<string | undefined> => {
    try {
      const names = path.split("/"), last = names.pop()!;
      let dir = root;
      for (const name of names) dir = await dir.getDirectory(name);
      return new TextDecoder().decode(await (await dir.getFile(last)).readable());
    } catch (e) { if (isNotFound(e)) return undefined; throw e; }
  };
  /** Null = cut short. */
  const json = async <T>(path: string): Promise<Partial<T> | null | undefined> => {
    const all = await text(path);
    try { return all === undefined ? undefined : JSON.parse(all) as Partial<T> | null; } catch { return null; }
  };
  /** The text files of the exhibits. The rest is made from these. */
  const needed = async (list: Partial<OwnList>) => {
    const cards = (await json<{ exhibits: { slug?: unknown }[] }>("exhibits.json"))?.exhibits;
    const slugs = new Set(Array.isArray(cards) ? cards.map((c) => c?.slug) : []);
    return Object.keys(list.files ?? {}).filter((path) => path === "exhibits.json" || (path.endsWith(".json") && slugs.has(path.slice(0, path.indexOf("/")))));
  };
  return { text, json, needed };
}
const isOurs = (l: Partial<OwnList> | null | undefined) => l === null || l?.format === "archie-files"; // another program can have a file of that name
const sizesIn = (list: Partial<OwnList>, path: string): number[] => [list.files?.[path] ?? []].flat();
/** git can give the lines another end. */
const hasSize = (all: string, sizes: readonly number[]): boolean => [all, all.replaceAll("\r\n", "\n")].some((t) => sizes.includes(new TextEncoder().encode(t).length));

/** False = a save began and did not end, or not all of its text files are here as it wrote them. True = nothing says so: a
 *  tree from an Archie without these lists is true too. It does not look at the pictures: an open counts the missing ones. */
export async function isWholeTree(fs: Filesystem): Promise<boolean> {
  const { text, json, needed } = await open(fs);
  const [marker, next, list] = await Promise.all([json<ArchieMarker>("archie.json"), json<OwnList>(NEW_LIST_FILE), json<OwnList>(OWN_LIST_FILE)]);
  // The second list has the generation from before its save. Another one in the marker: that save came to its end.
  if (next !== undefined && isOurs(next) && (!next || !marker || next.generation === marker.generation)) return false;
  if (!marker) return !(list !== undefined && isOurs(list)); // the marker is the last file of a save
  if (marker.files !== OWN_LIST_FILE) return true; // an older Archie wrote it since
  if (list === undefined || list === null) return false;
  if (!isOurs(list)) return true;
  if (list.generation !== marker.generation) return false;
  let isWhole = true;
  await mapLimit(await needed(list), PUBLISH_CONCURRENCY, async (path) => {
    if (!isWhole) return;
    const all = await text(path);
    isWhole &&= all !== undefined && hasSize(all, sizesIn(list, path));
  });
  return isWhole;
}

/** Has something else than the save that stopped here changed the text files since? A tool that syncs can bring the files of another
 *  computer before its `archie.json`. The two lists have each size that the save found or was about to write, so a file with
 *  another one is not of that save. One that is cut short can be: a drive can keep half of a write. */
export async function hasOthersWork(fs: Filesystem): Promise<boolean> {
  const { text, json, needed } = await open(fs);
  const [marker, list, next] = await Promise.all([json<ArchieMarker>("archie.json"), json<OwnList>(OWN_LIST_FILE), json<OwnList>(NEW_LIST_FILE)]);
  if (!list || !isOurs(list)) return false; // nothing to compare with
  // No save stopped here: each one takes its second list away only after `archie.json`. So these two are of two saves.
  if (next === undefined) return marker?.files === OWN_LIST_FILE && list.generation !== marker.generation;
  if (!next) return false;
  // The first list is written just before `archie.json`. Our save says in the second one which generation it then has.
  if (list.generation !== next.generation && list.generation !== next.next) return true;
  let isFound = false;
  await mapLimit(await needed(list), PUBLISH_CONCURRENCY, async (path) => {
    if (isFound) return;
    const all = await text(path);
    if (all === undefined || hasSize(all, [...sizesIn(list, path), ...sizesIn(next, path)])) return;
    try { JSON.parse(all); isFound = true; } catch { /* cut short */ }
  });
  return isFound;
}
