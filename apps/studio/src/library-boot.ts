// What a start reads from the working store, and what it may change there. App.svelte settles the tab's
// role first (writer-lock.svelte.ts). Only the writing tab migrates, replaces stale examples or stores
// the defaults: another tab may be writing, and a second writer would undo its work.
import { isBundledExample, LostLibraryError, NotAnArchieLibraryError } from "@render/core";
import { adoptOldHome, forgetOtherSites, openLibrarySiteId } from "./deploy/remembered.js";
import { parkedLibrary } from "./parked-library.js";
import { returnDrafts } from "./typing-draft.svelte.js";
import { mayPersist } from "./save-queue.svelte.js";
import { clearExhibitAnnotations, exhibitHasAnnotations, loadLibraryMeta, migrateResidentStoreIds, type ExhibitMeta, type LibraryMeta } from "./store.js";

export interface BootLibraryDeps {
  /** The bundled example exhibits. */
  defaults: readonly ExhibitMeta[];
  /** Show this library. */
  install: (meta: LibraryMeta) => void;
  /** Store the library on screen. */
  persist: () => Promise<unknown>;
}

/** A bundled example is stale when its media or its seed content changed. */
const isStale = (d: ExhibitMeta, p: ExhibitMeta): boolean =>
  p.objects.length !== d.objects.length || p.objects[0]?.source !== d.objects[0]?.source
  || p.seedVersion !== d.seedVersion;

/** Load the stored library and bring it up to date. Resolves to null, or to what to tell the author when it
 *  could not be opened. Then nothing was installed, and the session must not start: it would write over a
 *  library that it could not read. */
export async function bootLibrary(deps: BootLibraryDeps): Promise<string | null> {
  // ADR-0026 trigger 1 (studio-open): object ids move to the composed global scheme BEFORE anything reads
  // them. The engine is idempotent and never throws for a corrupt page, so a throw is a real write or read
  // failure. A torn migration leaves the marker absent, so the next start runs it again.
  try {
    await migrateResidentStoreIds(undefined, !mayPersist());
  } catch (e) {
    if (e instanceof NotAnArchieLibraryError || e instanceof LostLibraryError) return e.message; // a newer Archie stored it, or it cannot be found
    // Without the role: another tab took it in the middle. It runs the migration again; this one only reads.
    if (mayPersist()) {
      console.error("[migrate] object-id migration failed — refusing to boot the session", e);
      return "Couldn't prepare your library for this version of Archie. Your work is safe and untouched — reload to try again. Your previous version is preserved either way (a pre-migration snapshot, or the retained desktop copy).";
    }
  }
  let meta: LibraryMeta | null;
  try {
    meta = await loadLibraryMeta();
  } catch (e) {
    if (e instanceof LostLibraryError) return e.message;
    console.error("[store] library.json could not be read — refusing to boot the session", e);
    return "Couldn't read your library, so Archie hasn't opened it. Nothing was changed. Reload to try again."; // booting on defaults would persist them over a library that is still there
  }
  if (!meta) {
    if (mayPersist()) {
      forgetOtherSites(); // of a library that was stored here once: this new one was never published
      await deps.persist(); // first run — persist the defaults
    }
    return null;
  }
  if (mayPersist()) adoptOldHome(openLibrarySiteId());

  const parked = mayPersist() ? parkedLibrary() : null;
  if (parked) meta = parked;
  // Words that were in a field when the last page crashed. After what was parked: that can hold them already.
  const typed = mayPersist() ? await returnDrafts(meta) : { meta, stored() {} };
  const returned = typed.meta !== meta;
  meta = typed.meta;

  // Whose an exhibit is comes from its stored seedVersion, never from its slug: an author may choose the
  // name of an example, or have worked in one that Archie no longer bundles.
  const stale: string[] = [];
  const examples: ExhibitMeta[] = [];
  for (const d of deps.defaults) {
    const p = meta.exhibits.find((e) => e.slug === d.slug);
    if (p && !isBundledExample(p)) continue; // the author's exhibit holds this slug, so the example gives way
    if (p && !isStale(d, p)) { examples.push(p); continue; }
    // Notes in an example are never stored, so a stale copy with STORED notes was the author's for a time
    // (e.g. `bidar` during its sunset). It is theirs now, and the bundled one gives way.
    if (p && (await exhibitHasAnnotations(d.slug))) continue;
    stale.push(d.slug);
    examples.push(d);
  }
  const shown = new Set(examples.map((e) => e.slug));
  const rest = meta.exhibits.filter((e) => !shown.has(e.slug));
  const released = rest.some(isBundledExample);
  // Reconcile only the exhibit collection. The loaded record is authoritative for library-level
  // title/summary/rights/metadata; spreading the startup defaults here erased those fields on every boot,
  // including a saved library with zero exhibits.
  deps.install({ ...meta, exhibits: [...examples, ...rest.map(({ seedVersion: _, ...own }) => own)] });
  if ((stale.length === 0 && !released && !parked && !returned) || !mayPersist()) { typed.stored(); return null; }
  for (const slug of stale) {
    // Discard stale seed notes → reseed. There are none to lose (above), so a failure does not stop the start.
    await clearExhibitAnnotations(slug).catch((e: unknown) => console.warn(`[store] could not clear the example "${slug}"`, e));
  }
  if ((await deps.persist()) !== false) typed.stored();
  return null;
}
