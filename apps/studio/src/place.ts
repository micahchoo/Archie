// Place-addressable navigation model for Studio (ADR-0024). A *place* is a user's
// addressable position: the library, one of an exhibit's four pages, or one object's editor
// (CONTEXT.md → Navigation). Selected notes, panels, viewports and toggles are NEVER a
// place — those are transient screen state.
//
// This module is PURE (parse/serialize the URL grammar, resolve a place
// against the current library). It is a plain `.ts`, not `.svelte.ts`, so vitest runs it
// without the rune harness — the wiring that pushes history + drives the view lives in
// App.svelte, over this vocabulary.

export type Place =
  | { kind: "library" }
  | { kind: "overview"; slug: string }
  | { kind: "editor"; slug: string; objectId: string }
  /** All notes of the exhibit. */
  | { kind: "notes"; slug: string }
  /** The facts of the exhibit: title, description, credit, license, metadata. */
  | { kind: "about"; slug: string }
  /** The exhibit's narrative, at one section when it is named. */
  | { kind: "narrative"; slug: string; sectionId?: string };

export const LIBRARY: Place = { kind: "library" };

/** What a place named that the library no longer holds — drives the fallback notice (ADR-0024 #4). */
export type Missing =
  | { kind: "exhibit"; slug: string }
  | { kind: "object"; slug: string; objectId: string }
  | { kind: "section"; slug: string; sectionId: string };

// --- URL grammar (hash-based; see docs/research/routing-mechanism.md) ---
//   library   #/
//   overview  #/{slug}                 (the Exhibit rung)
//   notes     #/{slug}/notes           (pages of the exhibit; the published viewer has no such addresses)
//   about     #/{slug}/about
//   narrative #/{slug}/narrative
//             #/{slug}/s/{sectionId}   (the Section rung)
//   editor    #/{slug}/o/{objectId}    (the Object rung)
// This mirrors the established `<archie-viewer>` target cite-ladder (ADR-0021: Exhibit `#/{slug}`,
// Object `#/{slug}/o/<id>`, Note `#/{slug}/a/<id>`, Section `#/{slug}/s/<id>`) — Studio does not
// address the Note rung, and DEGRADES it UPWARD to the exhibit overview, exactly
// the degrade-upward philosophy that contract established. ADR-0024's consequence ("the viewer's URL
// scheme should eventually mirror place grammar") is served by sharing this grammar now.
//
// Hash routing is base-path- and static-host-safe: pushState with a "#…" URL keeps the pathname
// (`/studio/`) untouched, so identical code serves the GH-Pages deploy, the dev front-door proxy, and
// the Tauri webview with no server rewrites. Slugs/object ids contain no "/" by construction, but each
// segment is percent-encoded defensively.

export function serializePlace(p: Place): string {
  if (p.kind === "library") return "#/";
  const slug = encodeURIComponent(p.slug);
  if (p.kind === "overview") return `#/${slug}`;
  if (p.kind === "notes" || p.kind === "about") return `#/${slug}/${p.kind}`;
  if (p.kind === "editor") return `#/${slug}/o/${encodeURIComponent(p.objectId)}`;
  return p.sectionId === undefined ? `#/${slug}/narrative` : `#/${slug}/s/${encodeURIComponent(p.sectionId)}`;
}

const PAGES = { overview: "Items", notes: "Notes", about: "About", narrative: "Narrative" } as const;
/** The words for a place inside an exhibit: "Harvest, Narrative". Null for the library, and when it is gone. */
export function wordsForPlace(p: Place, exhibits: readonly { slug: string; title: string; objects: readonly { id: string; label: string }[] }[]): string | null {
  const ex = p.kind === "library" ? undefined : exhibits.find((e) => e.slug === p.slug);
  if (!ex || p.kind === "library") return null;
  const page = p.kind === "editor" ? ex.objects.find((o) => o.id === p.objectId)?.label : PAGES[p.kind];
  return page === undefined ? null : `${ex.title}, ${page}`;
}

/** Parse a `location.hash` ("#/a/o/b"), a bare fragment ("/a"), or "" into a place. Never throws. */
export function parsePlace(hash: string): Place {
  let h = hash;
  if (h.startsWith("#")) h = h.slice(1);
  const segs = h.split("/").filter((s) => s.length > 0).map(decodeSegment);
  if (segs.length === 0) return { kind: "library" };
  const slug = segs[0]!;
  // Anything else at slug-depth (a bare `{slug}`, a page that is unknown, or the viewer's `/a/` note, which Studio
  // doesn't address) degrades UP to the exhibit overview.
  if (segs.length >= 3 && segs[1] === "o") return { kind: "editor", slug, objectId: segs[2]! };
  if (segs.length >= 3 && segs[1] === "s") return { kind: "narrative", slug, sectionId: segs[2]! };
  if (segs[1] === "narrative" || segs[1] === "notes" || segs[1] === "about") return { kind: segs[1], slug };
  return { kind: "overview", slug };
}

function decodeSegment(s: string): string {
  try { return decodeURIComponent(s); } catch { return s; } // a malformed %xx degrades to the raw text
}

// --- Resolution / degradation (ADR-0024 #4) ---
// A place that no longer resolves degrades to its nearest surviving ancestor
// (section → narrative → overview, object → overview → library), reporting what was missing so the UI can name it. Same
// philosophy as render-core's absent-vs-failed per-item tolerance — never a dead-end screen.

export interface LibrarySnapshot {
  hasExhibit(slug: string): boolean;
  hasObject(slug: string, objectId: string): boolean;
  /** Without a section id: does the exhibit have a narrative, which is to say any section (ADR-0016)? */
  hasSection(slug: string, sectionId?: string): boolean;
}

export type Resolution = { place: Place; missing: Missing | null; degraded: boolean };

export function resolvePlace(target: Place, lib: LibrarySnapshot): Resolution {
  if (target.kind === "library") return { place: target, missing: null, degraded: false };
  if (!lib.hasExhibit(target.slug)) {
    return { place: LIBRARY, missing: { kind: "exhibit", slug: target.slug }, degraded: true };
  }
  if (target.kind === "overview" || target.kind === "notes" || target.kind === "about") return { place: target, missing: null, degraded: false };
  if (target.kind === "narrative") {
    const { slug, sectionId } = target;
    if (sectionId === undefined || lib.hasSection(slug, sectionId)) return { place: target, missing: null, degraded: false };
    const place: Place = lib.hasSection(slug) ? { kind: "narrative", slug } : { kind: "overview", slug };
    return { place, missing: { kind: "section", slug, sectionId }, degraded: true };
  }
  if (!lib.hasObject(target.slug, target.objectId)) {
    const missing: Missing = { kind: "object", slug: target.slug, objectId: target.objectId };
    return { place: { kind: "overview", slug: target.slug }, missing, degraded: true };
  }
  return { place: target, missing: null, degraded: false };
}

/** Build a snapshot from the live exhibit list (App passes `lib.meta.exhibits`). */
export function librarySnapshot(
  exhibits: readonly { slug: string; objects: readonly { id: string }[]; sections?: readonly { id: string }[] }[],
): LibrarySnapshot {
  return {
    hasExhibit: (slug) => exhibits.some((e) => e.slug === slug),
    hasObject: (slug, id) => exhibits.some((e) => e.slug === slug && e.objects.some((o) => o.id === id)),
    hasSection: (slug, id) => exhibits.some((e) => e.slug === slug && !!e.sections?.some((s) => id === undefined || s.id === id)),
  };
}

/** Show the page of the address, for a time in which nobody else follows it. Again when somebody went elsewhere meanwhile, and
 *  only then: `apply` corrects an address that names nothing, and a browser can refuse that (Chromium drops a change of the
 *  address when there were many). So an address that is still the one that was read ends it. */
export async function followAddress(address: () => string, apply: (place: Place) => Promise<void>, shown: () => string | null): Promise<void> {
  let read: string;
  do { read = address(); await apply(parsePlace(read)); } while (address() !== read && serializePlace(parsePlace(address())) !== shown());
}
