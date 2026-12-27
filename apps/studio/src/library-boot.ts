// What a start reads from the working store, and what it may change there. App.svelte settles the tab's
// role first (writer-lock.svelte.ts). Only the writing tab migrates, replaces stale examples or stores
// the defaults: another tab may be writing, and a second writer would undo its work.
import { NotAnArchieLibraryError } from "@render/core";
import { mayPersist } from "./save-queue.svelte.js";
import { clearExhibitAnnotations, exhibitHasAnnotations, loadLibraryMeta, migrateResidentStoreIds, type ExhibitMeta, type LibraryMeta } from "./store.js";

export interface BootLibraryDeps {
  /** The bundled example exhibits. */
  defaults: readonly ExhibitMeta[];
  /** Show this library. `userOwned` holds the example slugs that now belong to the author. */
  install: (meta: LibraryMeta, userOwned: ReadonlySet<string>) => void;
  /** Store the library on screen. */
  persist: () => Promise<unknown>;
}

/** A bundled example is stale when it is missing, or when its media or its seed content changed. */
const isStale = (d: ExhibitMeta, p: ExhibitMeta | undefined): boolean =>
  !p || p.objects.length !== d.objects.length || p.objects[0]?.source !== d.objects[0]?.source
  || (p.seedVersion ?? 0) !== (d.seedVersion ?? 0);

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
    if (e instanceof NotAnArchieLibraryError) return e.message; // a newer Archie stored it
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
    console.error("[store] library.json could not be read — refusing to boot the session", e);
    return "Couldn't read your library, so Archie hasn't opened it. Nothing was changed. Reload to try again."; // booting on defaults would persist them over a library that is still there
  }
  if (!meta) {
    if (mayPersist()) await deps.persist(); // first run — persist the defaults
    return null;
  }

  const stale: string[] = [];
  const userOwned = new Set<string>();
  const examples: ExhibitMeta[] = [];
  for (const d of deps.defaults) {
    const p = meta.exhibits.find((e) => e.slug === d.slug);
    if (p && !isStale(d, p)) { examples.push(p); continue; }
    // A stale copy with STORED annotations is a user's work, not a stale seed: templates never
    // save (the isTemplate gate), so notes can only exist if this slug spent time as a user
    // exhibit (e.g. `bidar` during its sunset). Reclaiming it would silently destroy those
    // notes — instead the user keeps the slug and the bundled template yields this boot.
    if (p && (await exhibitHasAnnotations(d.slug))) {
      userOwned.add(d.slug);
      examples.push(p);
      continue;
    }
    stale.push(d.slug);
    examples.push(d);
  }
  const defaultSlugs = new Set(deps.defaults.map((d) => d.slug));
  // Reconcile only the exhibit collection. The loaded record is authoritative for library-level
  // title/summary/rights/metadata; spreading the startup defaults here erased those fields on every boot,
  // including a saved library with zero exhibits.
  deps.install({ ...meta, exhibits: [...examples, ...meta.exhibits.filter((e) => !defaultSlugs.has(e.slug))] }, userOwned);
  if (stale.length === 0 || !mayPersist()) return null;
  for (const slug of stale) {
    // Discard stale seed notes → reseed. There are none to lose (above), so a failure does not stop the start.
    await clearExhibitAnnotations(slug).catch((e: unknown) => console.warn(`[store] could not clear the example "${slug}"`, e));
  }
  await deps.persist();
  return null;
}
