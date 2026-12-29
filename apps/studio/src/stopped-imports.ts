// What a page that closes in the middle of an import leaves for the next one. Only the page knows which files were to
// come, so nothing can go on with the import; but the person can hear that it stopped and how far it came.
// Two can run at the same time.
//
// The record is in the store and not in localStorage: Chromium writes that to the disk some seconds later, so a browser
// that was killed at the start of an import had lost it. Prior art: typing-draft.svelte.ts and act-record.ts, for the
// same reason; SQLite's rollback journal, which is on the disk before the first change that it is about.
import { openLibraryId } from "./open-library.js";
import { noteImport, takeStoppedImports, type Import } from "./storing.js";

const running = new Set<object>();
const ask = (e: Event) => e.preventDefault(); // the browser has its own words for the question

/** An import starts: until `end`, the browser asks before the page goes. */
export function importStarts(about: Import): ReturnType<typeof noteImport> {
  const noted = noteImport(about);
  running.add(noted);
  globalThis.addEventListener?.("beforeunload", ask);
  return {
    now: noted.now,
    end() {
      noted.end();
      running.delete(noted);
      if (running.size === 0) globalThis.removeEventListener?.("beforeunload", ask);
    },
  };
}

/** What the library page says after an import, with the way back. */
export interface Imported { message: string; slugs: string[]; inOpenLibrary: () => boolean }

/** Tell of the imports of an earlier page that did not end, each once. Items are told in their exhibit, with `say`; exhibits
 *  come back, for the library page. Ask it in the tab that may write: in another one the import can still run. */
export async function tellStoppedImports(exhibits: readonly { slug: string; objects: readonly unknown[] }[], say: (slug: string, message: string) => void): Promise<Imported | null> {
  let told: Imported | null = null;
  const library = openLibraryId();
  for (const it of await takeStoppedImports()) {
    if ("slugs" in it) {
      const slugs = it.slugs.filter((slug) => exhibits.some((e) => e.slug === slug));
      const message = stoppedMessage("exhibits", slugs.length, it.total, it.name);
      if (message) told = { message, slugs, inOpenLibrary: () => openLibraryId() === library };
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
