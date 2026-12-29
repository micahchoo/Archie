// What a page that closes in the middle of an import leaves for the next one. Only the page knows which files were to
// come, so nothing can go on with the import; but the person can hear that it stopped and how far it came.
// Each import has a key of its own, because two can run at the same time.
import { openLibraryId } from "./open-library.js";
import { readJson, safeKeys, safeRemove, writeJson } from "./persisted.js";

const PREFIX = "archie.import.";

type Import = { total: number } & (
  /** One exhibit for each folder or manifest. `name`: the folder that the person chose. */
  | { slugs: string[]; name?: string }
  /** Items into one exhibit, which had `before` of them. */
  | { slug: string; before: number });
export type StoppedImport = Import & { library: string | null };

const running = new Set<string>();
const ask = (e: Event) => e.preventDefault(); // the browser has its own words for the question

/** An import starts: until `end`, the browser asks before the page goes. */
export function importStarts(about: Import): { now: (about: Import) => void; end: () => void } {
  const key = `${PREFIX}${crypto.randomUUID()}`, library = openLibraryId();
  const now = (is: Import) => writeJson(key, { ...is, library });
  running.add(key);
  globalThis.addEventListener?.("beforeunload", ask);
  now(about);
  return {
    now,
    end() {
      safeRemove(key);
      running.delete(key);
      if (running.size === 0) globalThis.removeEventListener?.("beforeunload", ask);
    },
  };
}

const isStopped = (v: unknown): v is StoppedImport => typeof (v as StoppedImport | null)?.total === "number"
  && (Array.isArray((v as { slugs?: unknown }).slugs) || typeof (v as { slug?: unknown }).slug === "string");

/** What the library page says after an import, with the way back. */
export interface Imported { message: string; slugs: string[]; inOpenLibrary: () => boolean }

/** Tell of the imports of an earlier page that did not end, each once. Items are told in their exhibit, with `say`; exhibits
 *  come back, for the library page. Ask it in the tab that may write: in another one the import can still run. */
export function tellStoppedImports(exhibits: readonly { slug: string; objects: readonly unknown[] }[], say: (slug: string, message: string) => void): Imported | null {
  let told: Imported | null = null;
  for (const key of safeKeys(PREFIX)) {
    if (running.has(key)) continue;
    const it = readJson(key, isStopped);
    safeRemove(key);
    if (!it || it.library !== openLibraryId()) continue;
    if ("slugs" in it) {
      const slugs = it.slugs.filter((slug) => exhibits.some((e) => e.slug === slug));
      const message = stoppedMessage("exhibits", slugs.length, it.total, it.name);
      if (message) told = { message, slugs, inOpenLibrary: () => openLibraryId() === it.library };
    } else {
      const exhibit = exhibits.find((e) => e.slug === it.slug);
      const message = exhibit && stoppedMessage("items", Math.max(0, exhibit.objects.length - it.before), it.total);
      if (message) say(it.slug, message);
    }
  }
  return told;
}

/** `here`: how many of them are in the library. Null: all of them, so there is nothing to tell. */
function stoppedMessage(what: "exhibits" | "items", here: number, total: number, folder?: string): string | null {
  if (here >= total && !folder) return null;
  const came = here === 0 ? "Nothing of it is here" : `${here} of ${total} ${what} ${here === 1 ? "is" : "are"} here`;
  return `${folder ? `The import of “${folder}”` : "An import"} stopped when the page closed. ${came}${folder && here > 0 ? ", and the last can lack some of its items" : ""}.`;
}
