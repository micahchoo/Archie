import { asClientId } from "@render/core";
import type { IngestContext } from "./ingest-flows.js";
import type { ExhibitMeta } from "./store.js";

/** The minimal IngestContext replaceProjectFrom touches. Kept apart from makeCtx: the members missing here
 *  show which parts of the context that path does not use. */
export function replaceCtx(over: Partial<IngestContext> = {}): IngestContext {
  return {
    baseUrl: "/",
    lib: { meta: { exhibits: [] }, setMeta: () => {}, persist: async () => {} },
    author: () => asClientId("alice"),
    finishReplace: () => {},
    ...over,
  } as unknown as IngestContext;
}

/** Test fake: a minimal in-memory IngestContext. `currentSlug` is a mutable ref so a test can simulate the user
 *  navigating to a different exhibit mid-import — exactly the case the mid-flow-interruption fix guards. */
export function makeCtx(overrides: Partial<IngestContext> = {}) {
  const exhibits: ExhibitMeta[] = [];
  let currentSlug = "";
  let currentObjectId = "";
  const alerts: string[] = [];
  const notes: string[] = [];
  const ctx: IngestContext = {
    baseUrl: "/",
    lib: {
      meta: { exhibits },
      appendObject: async (slug: string, obj: any) => {
        const ex = exhibits.find((e) => e.slug === slug);
        if (ex) (ex.objects as any[]).push(obj);
      },
      // Bulk append (scale-fix): the import loops now commit a run of objects in ONE call (one library.json
      // persist) instead of one appendObject per object — mirror that here so persist-count spies are real.
      appendObjects: async (slug: string, objs: any[]) => {
        const ex = exhibits.find((e) => e.slug === slug);
        if (ex) (ex.objects as any[]).push(...objs);
      },
      setMeta: () => {},
      persist: async () => {},
      patchExhibit: (slug: string, fields: any) => {
        const ex = exhibits.find((e) => e.slug === slug);
        if (ex) Object.assign(ex, fields);
      },
    } as any,
    author: () => "alice" as any,
    currentSlug: () => currentSlug,
    storeReady: () => true,
    objects: () => (exhibits.find((e) => e.slug === currentSlug)?.objects ?? []) as any,
    currentObjectId: () => currentObjectId,
    itemOpen: () => false,
    currentReadings: () => [],
    session: () => ({}) as any,
    seedMaster: () => {},
    setPlate: () => {},
    setCurrentObjectId: (id: string) => { currentObjectId = id; },
    setImportStatus: () => {},
    setImportNote: (s: string) => { notes.push(s); },
    addPendingNotes: () => 0,
    setCollabNote: () => {},
    canvasIdOf: (id: string) => id,
    switchObject: () => {},
    toEditor: () => {},
    newExhibit: async (title: string) => {
      const slug = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "exhibit";
      exhibits.push({ id: `ex-${slug}`, slug, title, objects: [] } as unknown as ExhibitMeta);
      currentSlug = slug; // mirrors App.svelte's newExhibit -> openExhibit side effect
    },
    // Non-navigating create (Archie-cbf6): pushes the exhibit + returns its slug WITHOUT moving currentSlug —
    // mirrors App's createExhibitInLibrary. The collection batch uses this so it never opens each exhibit.
    newExhibitInLibrary: async (title: string, content: Partial<ExhibitMeta>, before?: (slug: string) => unknown) => {
      const slug = title.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-") || "exhibit";
      await before?.(slug);
      exhibits.push({ objects: [], ...content, id: `ex-${slug}`, slug, title } as unknown as ExhibitMeta);
      return slug;
    },
    openExhibit: async (slug: string) => { currentSlug = slug; },
    bump: () => {},
    finishReplace: () => {},
    confirmReplace: async () => true,
    confirmTurned: async () => true,
    alert: (msg: string) => alerts.push(msg),
    ...overrides,
  };
  return { ctx, exhibits, alerts, notes, switchTo: (slug: string) => { currentSlug = slug; } };
}
