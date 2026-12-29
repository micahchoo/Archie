// What a page that closes in the middle of an import leaves for the next one. Only the page knows which files were to
// come, so nothing can go on with the import; but the person can hear that it stopped and how far it came.
// Two can run at the same time.
//
// The record is in the store and not in localStorage: Chromium writes that to the disk some seconds later, so a browser
// that was killed at the start of an import had lost it. Prior art: typing-draft.svelte.ts and act-record.ts, for the
// same reason; SQLite's rollback journal, which is on the disk before the first change that it is about.
import { openLibraryId } from "./open-library.js";
import { importsElsewhere, noteImport, takeStoppedImports, type Import } from "./storing.js";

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

/** For a tab that can only read, before it takes over: the import that this would stop. Null: none runs. */
export async function importElsewhere(): Promise<string | null> {
  const [it] = await importsElsewhere().catch(() => []);
  if (!it) return null;
  const what = "slugs" in it ? "exhibit" : "item";
  return `An import${it.total > 0 ? ` of ${it.total} ${what}${it.total === 1 ? "" : "s"}` : ""} is running in the other tab. If you take over editing, it stops, and only what has come by then stays.`;
}

/** Tell of the imports of an earlier page that did not end, each once. `tookOver`: this page took the role from it.
 *  Items are told in their exhibit, with `say`; exhibits come back, for the library page. Ask it in the tab that may
 *  write: in another one the import can still run. */
export async function tellStoppedImports(exhibits: readonly { slug: string; title: string; objects: readonly unknown[] }[], say: (slug: string, message: string) => void, tookOver = false): Promise<Imported | null> {
  const library = openLibraryId(), when = tookOver ? "you took over editing" : "the page closed";
  const bySlug = (slug: string | undefined) => exhibits.find((e) => e.slug === slug);
  const messages: string[] = [], slugs: string[] = [];
  for (const it of await takeStoppedImports()) {
    if ("slugs" in it) {
      const here = it.slugs.filter(bySlug), last = bySlug(it.slugs.at(-1)); // not here: the page ended before it was stored
      const part = last && last.objects.length < (it.files ?? 0) ? `, and “${last.title}” has ${last.objects.length} of its ${it.files} files` : "";
      if (here.length >= it.total && it.total > 0 && !part) continue;
      messages.push(`${it.name ? `The import of “${it.name}”` : "An import"} stopped when ${when}. ${came(here.length, it.total, "exhibits")}${part}.`);
      slugs.push(...here);
    } else {
      const exhibit = bySlug(it.slug), here = Math.max(0, (exhibit?.objects.length ?? 0) - it.before);
      if (exhibit && here < it.total) say(it.slug, `The import into “${exhibit.title}” stopped when ${when}. ${came(here, it.total, "items")}.`);
    }
  }
  return messages.length > 0 ? { message: messages.join(" "), slugs, inOpenLibrary: () => openLibraryId() === library } : null;
}
const came = (here: number, total: number, what: string): string => here === 0 ? "Nothing of it is here" : `${here} of ${total} ${what} ${here === 1 ? "is" : "are"} here`;
