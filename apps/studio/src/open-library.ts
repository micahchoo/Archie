// Which stored library this page has open, by the name of its directory (@render/core library-dir.ts).
// Another tab can take the writer role and open another library over it. What this page shows is then gone
// from the store, so a page stays with the library that it read first: it never reads a part of another one.
// Plain module state: notes, the bound copy and the store all ask, and none of them owns the others.

let open: string | null | undefined; // undefined = nothing read yet; null = the first layout, which has no name

export class LibraryReplacedError extends Error {
  override name = "LibraryReplacedError";
  constructor() { super("Another tab opened a different library here. Reload this tab to see it."); }
}

/** The library of this page. Null also before anything was read. */
export const openLibraryId = (): string | null => open ?? null;

/** Has this page read its library yet? */
export const libraryIsKnown = (): boolean => open !== undefined;

/** The store holds `id` now. Throws when this page has another one open. */
export function assertSameLibrary(id: string | null): void {
  if (open === undefined) open = id;
  else if (open !== id) throw new LibraryReplacedError();
}

/** This page has just made `id` the stored library. */
export function openedLibrary(id: string): void { open = id; }

/** Test seam: a page that has read nothing yet. */
export function forgetLibraryForTests(): void { open = undefined; }
