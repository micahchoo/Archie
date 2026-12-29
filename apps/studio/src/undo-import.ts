// Undo import. Nothing brings back what it takes, so it takes only an exhibit that is still as the import made it. What
// this page remembers of its own acts is not enough for that: a friend's file can bring notes, and another tab can have
// written. So the exhibit is compared, and what is stored for it is looked at.
import { openLibraryId } from "./open-library.js";
import { assertMayPersist, savesEnded } from "./save-queue.svelte.js";
import { holdsWriting, removeOwnMedia, type ExhibitMeta } from "./store.js";

/** The exhibits as imports made them, by address. */
const made = new Map<string, string>();
/** Without its date: an edit that was taken back moves it too. */
const contentOf = (e: ExhibitMeta): string => JSON.stringify({ ...e, changedAt: undefined, sectionsFrom: undefined });

/** An import has ended: this is what it made. */
export function rememberImport(exhibits: readonly ExhibitMeta[], slugs: readonly string[]): void {
  for (const e of exhibits) if (slugs.includes(e.slug)) made.set(e.slug, contentOf(e));
}

export interface UndoImportDeps {
  exhibits: () => readonly ExhibitMeta[];
  /** The exhibit whose notes this page holds. */
  openExhibit: () => string | null;
  /** Take them out of the list. False: the new list is not stored. */
  remove: (slugs: string[]) => Promise<boolean>;
}

/** Returns the exhibits that stay, because somebody changed them since. Throws, with nothing removed, in a tab that may not write. */
export async function undoImport(slugs: readonly string[], deps: UndoImportDeps): Promise<ExhibitMeta[]> {
  assertMayPersist();
  const library = openLibraryId();
  await savesEnded(); // a file that lands later would stay
  const asked = deps.exhibits().filter((e) => slugs.includes(e.slug));
  const written = new Set<string>();
  for (const { slug } of asked) if (await holdsWriting(slug)) written.add(slug);
  if (openLibraryId() !== library) return []; // it can have exhibits at the same addresses
  // The list is asked again: an edit can come while the store is read.
  const now = deps.exhibits().filter((e) => slugs.includes(e.slug));
  const isAsMade = (e: ExhibitMeta) => !written.has(e.slug) && e.slug !== deps.openExhibit() && made.get(e.slug) === contentOf(e);
  const go = now.filter(isAsMade);
  // The files last, and only when the stored list does not name them any more.
  if (go.length > 0 && await deps.remove(go.map((e) => e.slug)) && openLibraryId() === library) {
    for (const e of go) made.delete(e.slug);
    await removeOwnMedia(go);
  }
  return now.filter((e) => !go.includes(e));
}

/** What the person hears about those that stay. */
export function stayMessage(stay: readonly { title: string }[]): string {
  const names = stay.slice(0, 3).map((e) => `“${e.title}”`), more = stay.length - names.length;
  const who = more > 0 ? `${names.join(", ")} and ${more} more` : names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return stay.length === 1 ? `${who} stays, because it was changed after the import.` : `${who} stay, because they were changed after the import.`;
}
