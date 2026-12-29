// One read of the working library that shows no half of an act. Studio keeps a library in many files. A move (ADR-0031),
// a turned picture (ADR-0033) or a join of two libraries (ADR-0032) changes several of them, one after the other. While it
// runs, and after a page that stopped in the middle, a file beside library.json says so. Only Studio can end the act.
import { isNotFound, openLibraryDir, type FsDirectory } from "@render/core";
import { StudioHasToFinishError } from "@render/reader/library";
import { studioPath, viewerPath } from "../../../archie.config.json"; // by name: its comments are not for visitors

const LOOKS = 20, WAIT_MS = 250; // a move of a long film takes longer, and then Studio says when it is done (LIVE_CHANNEL)

/** Studio is beside this app on the same site, or the two would not share a library. */
const STUDIO = `${import.meta.env.BASE_URL.replace(/\/*$/, "/").replace(new RegExp(`${viewerPath}$`), "")}${studioPath}`;

/** Run `read` over the library in `folder`, again if an act of Studio went through it. Rejects when an act does not end. */
export async function readWhole<T>(folder: () => Promise<FsDirectory>, read: () => Promise<T>): Promise<T> {
  for (let look = 0; look < LOOKS; look++) {
    if (look > 0) await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
    const before = await places(folder);
    if (!before) continue;
    let result: T;
    try { result = await read(); } catch (e) {
      if (staysIn(before, await places(folder))) throw e; // no act is the reason
      continue;
    }
    if (staysIn(before, await places(folder))) return result;
  }
  throw new StudioHasToFinishError(STUDIO);
}

type Places = ReadonlyMap<string, string>;
/** Where each exhibit and item is, and which picture it has. Null while an act has not ended. */
async function places(folder: () => Promise<FsDirectory>): Promise<Places | null> {
  const found = new Map<string, string>();
  let dir: FsDirectory;
  try { dir = (await openLibraryDir(await folder())).dir; } catch (e) {
    if (isNotFound(e)) return found;
    throw e;
  }
  if (await textOf(dir, "moving.json") !== null || hasOpenTurn(await textOf(dir, "turning.json")) || isWhole(await textOf(dir, "joining.json"))) return null;
  let library: { exhibits?: { id: string; slug: string; objects?: { id: string; source: string; width?: number }[] }[] };
  try { library = JSON.parse(await textOf(dir, "library.json") ?? "{}") as typeof library; } catch { return found; } // `read` says what is wrong
  for (const { id, slug, objects = [] } of library.exhibits ?? []) {
    found.set(id, slug);
    for (const o of objects) found.set(`${id} ${o.id}`, `${slug} ${o.source} ${o.width}`);
  }
  return found;
}
/** A turn that has ended stays in its file until the next start of Studio removes the first picture. */
function hasOpenTurn(text: string | null): boolean {
  try { return (JSON.parse(text ?? "[]") as { done?: true }[]).some((turn) => !turn.done); } catch { return false; } // the page stopped while it wrote this, so before all else
}
/** The record of a join goes when the join, or its Undo, has ended. One that is cut off changed nothing: it counts when it is whole. */
function isWhole(text: string | null): boolean {
  try { return JSON.parse(text ?? "null") !== null; } catch { return false; }
}
/** Is all that was there still there? What came in addition is no matter: an import adds item after item. */
const staysIn = (before: Places, now: Places | null): boolean => now !== null && [...before].every(([what, where]) => now.get(what) === where);

async function textOf(dir: FsDirectory, name: string): Promise<string | null> {
  try { return new TextDecoder().decode(await (await dir.getFile(name)).readable()); } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}
