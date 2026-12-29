// Viewer top-level hash routing ("one smart hall").
// The single client shell owns ALL exhibits, so the route is slug-qualified — the grammar MOVES
// up from page-local `#/a/<id>` (deeplink.ts, when each exhibit had its own page) to:
//   `#/`                          → the Library Gallery
//   `#/<slug>`                    → an Exhibit, at the page it opens with
//   `#/<slug>/items`              → its Items page (`/notes`, `/narrative` and `/about` likewise). An id never stands here: ids follow
//                                   a letter of their own, below. A reader that does not know a page opens the exhibit.
//   `#/<slug>/o/<objectId>`       → an Exhibit, landing on a whole Object (cite ladder, ADR-0018)
//   `#/<slug>/s/<sectionId>`      → an Exhibit, landing on a Section (cite ladder, ADR-0021)
//   `#/<slug>/a/<noteId>[?xywh=]` → an Exhibit, landing on a note (cold-arrival)
//   `?compare=<id>,<id>`        → with an item, a note or a section: two readings side by side (ADR-0007). A reader that does
//                                   not know it opens the same place without the comparison.
//   `?reading=<id>`             → the same, for the one reading that is chosen
//   `?src=<zip-url>`              → a hosted-zip pointer (ADR-0009) that COMPOSES with any of the
//                                   above: open that `.archie.zip` first, then apply the rest of the
//                                   hash. A query param, NOT a path segment — so it can't collide
//                                   with a slug and `#/voynich/a/n3?src=…` opens AND deep-links.
// Pure + corpus-tested here; the shell (apps/viewer ViewerShell) consumes it.

/** A page of an exhibit that has an address of its own. */
export type ExhibitPage = "items" | "notes" | "narrative" | "about";
const PAGES: readonly string[] = ["items", "notes", "narrative", "about"] satisfies ExhibitPage[];

export type ViewerRoute =
  | { view: "gallery"; src?: string }
  | { view: "exhibit"; slug: string; page?: ExhibitPage; noteId?: string; objectId?: string; sectionId?: string; xywh?: string; t?: string; compare?: [string, string]; reading?: string; src?: string };

/**
 * Parse a location hash into a ViewerRoute. Structural only — an empty/garbage path falls back to
 * the Gallery and NEVER throws; whether a well-formed slug actually exists is the shell's call
 * (it 404s the fetch → error state), not the parser's. `?src=` is extracted for ANY route.
 */
export function parseRoute(hash: string): ViewerRoute {
  let h = hash.startsWith("#") ? hash.slice(1) : hash;
  if (h.startsWith("/")) h = h.slice(1);

  const qIdx = h.indexOf("?");
  const path = qIdx === -1 ? h : h.slice(0, qIdx);
  const params = qIdx === -1 ? null : new URLSearchParams(h.slice(qIdx + 1));
  // ?src=<zip-url> (ADR-0009): a hosted-zip pointer that composes with any route. URLSearchParams
  // decodes the percent-encoded url (its own :/?& survive). Empty string → undefined (no key emitted).
  const src = params?.get("src") || undefined;

  const parts = path.split("/").filter((p) => p.length > 0); // drop empties (trailing slash, `//`)
  if (parts.length === 0) return src ? { view: "gallery", src } : { view: "gallery" };

  const slug = parts[0]!;
  const route: Extract<ViewerRoute, { view: "exhibit" }> = { view: "exhibit", slug };
  // `/a/<noteId>` tail → land on a note; xywh (spatial) and t (temporal, e.g. audio offset)
  // are only meaningful alongside a note target.
  if (parts.length >= 3 && parts[1] === "a" && parts[2]) {
    route.noteId = parts[2];
    const xywh = params?.get("xywh");
    if (xywh) route.xywh = xywh;
    const t = params?.get("t");
    if (t) route.t = t;
  } else if (parts.length >= 3 && parts[1] === "o" && parts[2]) {
    // `/o/<objectId>` tail → land on a whole Object (cite ladder, ADR-0018).
    route.objectId = parts[2];
  } else if (parts.length >= 3 && parts[1] === "s" && parts[2]) {
    // `/s/<sectionId>` tail → land on a Section (cite ladder, ADR-0021).
    route.sectionId = parts[2];
  } else if (parts.length === 2 && PAGES.includes(parts[1]!)) {
    route.page = parts[1] as ExhibitPage;
  }
  const onPlace = !!(route.noteId || route.objectId || route.sectionId);
  const [first, second, ...more] = params?.get("compare")?.split(",") ?? [];
  if (onPlace && first && second && first !== second && more.length === 0) route.compare = [first, second];
  const reading = params?.get("reading");
  if (onPlace && reading) route.reading = reading;
  if (src) route.src = src;
  return route;
}

/** Inverse of parseRoute — build a canonical hash for a route (link-building, breadcrumb targets). */
export function routeToHash(route: ViewerRoute): string {
  let h: string;
  if (route.view === "gallery") {
    h = "#/";
  } else {
    h = `#/${route.slug}`;
    if (route.noteId) {
      h += `/a/${route.noteId}`;
      // xywh + t are independent query params; either or both may ride along.
      const q: string[] = [];
      if (route.xywh) q.push(`xywh=${route.xywh}`);
      if (route.t) q.push(`t=${route.t}`);
      if (q.length) h += `?${q.join("&")}`;
    } else if (route.objectId) {
      h += `/o/${route.objectId}`;
    } else if (route.sectionId) {
      h += `/s/${route.sectionId}`;
    } else if (route.page) {
      h += `/${route.page}`;
    }
  }
  if (route.view === "exhibit" && (route.noteId || route.objectId || route.sectionId)) {
    const chosen = route.compare ? `compare=${route.compare.map(encodeURIComponent).join(",")}` : route.reading ? `reading=${encodeURIComponent(route.reading)}` : "";
    if (chosen) h += `${h.includes("?") ? "&" : "?"}${chosen}`;
  }
  // ?src= is appended last and percent-encoded (its :/?& would otherwise break the outer hash).
  if (route.src) h += `${h.includes("?") ? "&" : "?"}src=${encodeURIComponent(route.src)}`;
  return h;
}
