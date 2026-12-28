// Which addresses a new exhibit must not get. The list of exhibits does not name everything that is stored: a list that
// was lost leaves the notes and pictures of its exhibits, and a new exhibit at such an address would show them.
import { NotStoredError } from "./library-meta.svelte.js";
import { hasParkedNotes } from "./parked-notes.js";
import { storedAddresses } from "./store.js";

/** Is something stored for this address? Ask it for `base` and for `base` with an ending. When nobody can
 *  tell, no exhibit is made: this throws NotStoredError, whose message is for the person. */
export async function addressesInStore(base: string): Promise<(slug: string) => boolean> {
  const stored = await storedAddresses(base).catch((e: unknown) => {
    console.error("[store] the stored exhibits could not be read", e);
    throw new NotStoredError("The exhibit wasn't created, because Archie couldn't read what is stored here. Reload the page, then try again.");
  });
  return (slug) => stored.has(slug) || hasParkedNotes(slug);
}
