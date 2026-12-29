// Which addresses a new exhibit must not get. The list of exhibits does not name everything that is stored: a list that
// was lost leaves the notes and pictures of its exhibits, and a new exhibit at such an address would show them.
import { NotStoredError } from "./library-meta.svelte.js";
import { hasParkedNotes } from "./parked-notes.js";
import { movingAddresses } from "./stopped-move.js";
import { storedAddresses, type ExhibitMeta } from "./store.js";

/** Is something stored for this address? Ask it for `base` and for `base` with an ending. When nobody can
 *  tell, no exhibit is made: this throws NotStoredError, whose message is for the person. */
export async function addressesInStore(base: string): Promise<(slug: string) => boolean> {
  const [stored, moving] = await Promise.all([storedAddresses(base), movingAddresses()]).catch((e: unknown) => {
    console.error("[store] the stored exhibits could not be read", e);
    throw new NotStoredError("The exhibit wasn't created, because Archie couldn't read what is stored here. Reload the page, then try again.");
  });
  return (slug) => stored.has(slug) || moving.has(slug) || hasParkedNotes(slug);
}

/** Has an exhibit this address, or the id that a new exhibit would get from it? An exhibit that moved keeps its id, so its
 *  first address stays closed to a new one (ADR-0031). */
export const isInUse = (exhibits: readonly ExhibitMeta[], slug: string): boolean => exhibits.some((e) => e.slug === slug || e.id === `ex-${slug}`);
