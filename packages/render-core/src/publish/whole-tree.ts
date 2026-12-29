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

/** False = a save began and did not end, or not all of its text files are here as it wrote them. True = nothing says so: a
 *  tree from an Archie without these lists is true too. It does not look at the pictures: an open counts the missing ones. */
export async function isWholeTree(fs: Filesystem): Promise<boolean> {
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
  const [marker, next, list] = await Promise.all([json<ArchieMarker>("archie.json"), json<OwnList>(NEW_LIST_FILE), json<OwnList>(OWN_LIST_FILE)]);
  const isOurs = (l: Partial<OwnList> | null | undefined) => l === null || l?.format === "archie-files"; // another program can have a file of that name
  // The second list has the generation from before its save. Another one in the marker: that save came to its end.
  if (next !== undefined && isOurs(next) && (!next || !marker || next.generation === marker.generation)) return false;
  if (!marker) return !(list !== undefined && isOurs(list)); // the marker is the last file of a save
  if (marker.files !== OWN_LIST_FILE) return true; // an older Archie wrote it since
  if (list === undefined || list === null) return false;
  if (!isOurs(list)) return true;
  if (list.generation !== marker.generation) return false;
  const cards = (await json<{ exhibits: { slug?: unknown }[] }>("exhibits.json"))?.exhibits;
  const slugs = new Set(Array.isArray(cards) ? cards.map((c) => c?.slug) : []);
  const needed = Object.entries(list.files ?? {}).filter(([path]) => path === "exhibits.json" || (path.endsWith(".json") && slugs.has(path.slice(0, path.indexOf("/")))));
  let isWhole = true;
  await mapLimit(needed, PUBLISH_CONCURRENCY, async ([path, size]) => {
    if (!isWhole) return;
    const all = await text(path), has = (t: string) => [size].flat().includes(new TextEncoder().encode(t).length);
    isWhole &&= all !== undefined && (has(all) || has(all.replaceAll("\r\n", "\n"))); // git can give the lines another end
  });
  return isWhole;
}
