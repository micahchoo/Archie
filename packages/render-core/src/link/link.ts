// Linkability resolution (CONTEXT linkability v1, locked frame "linkable + navigable").
//
// Intra-Library: links are STRUCTURED refs (stable logicalIds), resolved to a published display
// URL at publish time (auto-updating if the path changes, since the URL is projected not stored)
// and publish-time validatable against the index of what the Library holds. Cross-Library links reuse
// the Q8 deep-link (#/a/<id>) — no separate link system (CONTEXT). Pure.

import { buildNoteDeepLink, parseNoteDeepLink } from "../url/deeplink.js";
import { parseRoute, routeToHash, type ViewerRoute } from "../url/route.js";
import type { LogicalId } from "../wadm/brand.js";
import type { AnnotationLog, AnnotationRecord } from "../wadm/types.js";
import type { Exhibit } from "../model/model.js";
import { canvasIdFor, rebaseCanvasId } from "../iiif/canvasid.js";
import { headsByLogicalId } from "../spine/heads.js";
import { targetSource } from "../spine/serialize.js";

/** A structured intra-Library link target (what ⌘K stores). */
export interface LinkTarget {
  exhibitSlug: string;
  /** Target a specific Note... */
  noteLogicalId?: LogicalId;
  /** ...or a whole Object (the cite ladder's Object rung — "see this folio", ADR-0018)... */
  objectId?: string;
  /** ...or a Range (narrative section)... */
  rangeId?: string;
  /** ...or a bare region on the exhibit's object. */
  xywh?: string;
}

/** A target with, for a note on a recording, the moment in it. It is a type of its own for now, because the fields of
 *  `LinkTarget` are listed in `migrate/object-ids.ts`, which changes elsewhere at present: then it is one field there. */
export interface TimedLinkTarget extends LinkTarget {
  /** In seconds: `12.5`, or `10,20` for a passage. */
  t?: string;
}

/** What a link into one exhibit can point at. */
export interface LinkableExhibit {
  objects: ReadonlySet<string>;
  sections: ReadonlySet<string>;
  /** The current version of each note that a page of the exhibit shows. */
  notes: ReadonlyMap<LogicalId, AnnotationRecord>;
}

/** Everything in a library that a link can point at, by exhibit slug. */
export type LinkIndex = ReadonlyMap<string, LinkableExhibit>;

/**
 * List what a link can point at. The exhibits, objects and sections come from the library itself, so an
 * exhibit without notes is there too. The notes come from the logs: a deleted note is not there, and
 * neither is a note on an object that the exhibit no longer has, because no page shows it.
 * Pass only the exhibits that the copy will hold: a link to any other has nowhere to go in it.
 */
export function buildLinkIndex(exhibits: readonly Pick<Exhibit, "id" | "slug" | "objects" | "sections">[], getLog: (exhibitId: string) => AnnotationLog): LinkIndex {
  return new Map(exhibits.map(({ id, slug, objects: objs, sections }) => {
    const objects = new Set<string>(objs.map((o) => o.id));
    const canvases = new Set([...objects].map((o) => canvasIdFor("", slug, o)));
    const notes = new Map<LogicalId, AnnotationRecord>();
    for (const [logicalId, heads] of headsByLogicalId(getLog(id))) {
      // An unresolved merge can leave several heads. The note is there while one of them is.
      const shown = heads.filter((h) => !h.deleted && canvases.has(rebaseCanvasId(targetSource(h), "", slug, (o) => objects.has(o))));
      if (shown.length > 0) notes.set(logicalId, shown.at(-1)!);
    }
    return [slug, { objects, sections: new Set((sections ?? []).map((s) => s.id)), notes }];
  }));
}

export interface ResolveOptions {
  /** Published base, e.g. `https://user.github.io/lib/`. Default "" (relative). */
  baseUrl?: string;
}

/**
 * Project a structured ref to a published display URL using the pinned grammar
 * `{baseUrl}{exhibitSlug}/` + the `#/a/<id>` deep-link fragment. A note ref gets the fragment;
 * a bare exhibit ref resolves to the exhibit root.
 */
export function resolveLink(target: TimedLinkTarget, opts: ResolveOptions = {}): string {
  const exhibitUrl = `${opts.baseUrl ?? ""}${target.exhibitSlug}/`;
  if (target.noteLogicalId !== undefined) {
    const fragment = buildNoteDeepLink(target.noteLogicalId, target);
    return `${exhibitUrl}${fragment}`;
  }
  if (target.objectId !== undefined) return `${exhibitUrl}#/o/${target.objectId}`;
  if (target.rangeId !== undefined) return `${exhibitUrl}#/s/${target.rangeId}`;
  return exhibitUrl;
}

export interface ViewerLinkOptions {
  /** The interactive single-shell Viewer's base URL (the canonical instance, ADR-0013). Cites resolve
   *  here so a click lands in the live reading experience; same-origin hash nav routes IN-APP (no reload,
   *  ViewerShell listens on hashchange). Normally always supplied at publish (STATIC_PAGE_OPTS). */
  viewerBase?: string;
  /** Data-tree base — used ONLY for the no-viewer fallback below. */
  dataBase?: string;
}

/**
 * Project a structured ref to a NAVIGABLE display URL for the single-shell Viewer — the publish-time
 * rewrite target for in-prose cites. Distinct from {@link resolveLink}/{@link encodeLinkRef}, whose
 * `{slug}/#/a/<id>` grammar is the FROZEN stored `archie:` form (it round-trips and lives in users'
 * logs — never change it). This projector instead emits the route grammar `parseRoute` consumes, via
 * `routeToHash`, so the two can't drift (the old projection emitted the dead per-exhibit-page form,
 * dropping the noteId in the single-shell router). With no viewerBase, degrades
 * to the durable static-archival anchor `{dataBase}{slug}/index.html#note-<id>` (ADR-0014) — always
 * present in the published tree.
 */
export function resolveViewerLink(target: TimedLinkTarget, opts: ViewerLinkOptions = {}): string {
  if (opts.viewerBase !== undefined) {
    const route: ViewerRoute =
      target.noteLogicalId !== undefined
        ? { view: "exhibit", slug: target.exhibitSlug, noteId: target.noteLogicalId, ...(target.xywh !== undefined ? { xywh: target.xywh } : {}), ...(target.t !== undefined ? { t: target.t } : {}) }
        : target.objectId !== undefined
          ? { view: "exhibit", slug: target.exhibitSlug, objectId: target.objectId }
          : target.rangeId !== undefined
            ? { view: "exhibit", slug: target.exhibitSlug, sectionId: target.rangeId }
            : { view: "exhibit", slug: target.exhibitSlug };
    return `${opts.viewerBase}${routeToHash(route)}`;
  }
  const page = `${opts.dataBase ?? ""}${target.exhibitSlug}/index.html`;
  if (target.noteLogicalId !== undefined) return `${page}#note-${target.noteLogicalId}`;
  if (target.objectId !== undefined) return `${page}#object-${target.objectId}`;
  if (target.rangeId !== undefined) return `${page}#section-${target.rangeId}`;
  return page;
}

// ---- Rich cite rendering: classify a resolved cite href into its ladder type (ADR-0018 / Phase 4) ----
//
// The render-mode mapping is a function of
// the cite TYPE, so the viewer first needs the type. classifyCite reads a RESOLVED viewer href (the
// publish-time rewrite output) — both the live SPA route (`#/<slug>[/a/<id>?xywh | /o/<id> | /s/<id>]`) and the
// static-archival fallback (`…/<slug>/index.html[#note-<id> | #object-<id> | #section-<id>]`). An href
// whose slug isn't known, or any external/cross-library link, is `external` (→ plain link).

export type CiteKind = "exhibit" | "object" | "section" | "note" | "region" | "external";

export interface ClassifiedCite {
  kind: CiteKind;
  slug?: string;
  objectId?: string;
  sectionId?: string;
  noteId?: string;
  /** Present only for `region` — a note cite carrying a sub-region selector. */
  xywh?: string;
}

/** Classify a resolved cite href into its ladder type for type-driven rendering. */
export function classifyCite(href: string, knownSlugs: ReadonlySet<string>): ClassifiedCite {
  const hashAt = href.indexOf("#");
  // Live SPA route: the fragment is the slug-qualified hash grammar parseRoute consumes.
  if (hashAt !== -1 && href.slice(hashAt).startsWith("#/")) {
    const route = parseRoute(href.slice(hashAt));
    if (route.view === "exhibit" && knownSlugs.has(route.slug)) {
      if (route.noteId !== undefined) {
        return route.xywh !== undefined
          ? { kind: "region", slug: route.slug, noteId: route.noteId, xywh: route.xywh }
          : { kind: "note", slug: route.slug, noteId: route.noteId };
      }
      if (route.objectId !== undefined) return { kind: "object", slug: route.slug, objectId: route.objectId };
      if (route.sectionId !== undefined) return { kind: "section", slug: route.slug, sectionId: route.sectionId };
      return { kind: "exhibit", slug: route.slug };
    }
    return { kind: "external" };
  }
  // Static-archival fallback: `…/<slug>/index.html[#note-<id> | #object-<id> | #section-<id>]`.
  const anchor = hashAt !== -1 ? href.slice(hashAt + 1) : "";
  const pathPart = hashAt !== -1 ? href.slice(0, hashAt) : href;
  const m = pathPart.match(/\/([a-z0-9_-]+)\/(?:index\.html)?$/i);
  if (m && knownSlugs.has(m[1]!)) {
    const slug = m[1]!;
    if (anchor.startsWith("note-")) return { kind: "note", slug, noteId: anchor.slice("note-".length) };
    if (anchor.startsWith("object-")) return { kind: "object", slug, objectId: anchor.slice("object-".length) };
    if (anchor.startsWith("section-")) return { kind: "section", slug, sectionId: anchor.slice("section-".length) };
    return { kind: "exhibit", slug };
  }
  return { kind: "external" };
}

/**
 * The place in the open library (`#/{slug}…`) that a link of a published text leads to. Null for a link to anywhere else.
 *
 * The text holds one address, and it is read from pages at different depths, from other domains, from a zip and inside
 * other pages. So the reader does not follow the address: it finds the place in it. `roots` are the addresses that this
 * library, or a viewer of it, is known by; an address relative to the library needs none. Another site can have an
 * exhibit of the same name, so a slug alone proves nothing.
 */
export function placeInLibrary(href: string, knownSlugs: ReadonlySet<string>, roots: Iterable<string>): string | null {
  const bare = (url: string) => url.replace(/^https?:/i, "");
  let inside = /^([a-z][a-z0-9+.-]*:|\/)/i.test(href) ? null : href.replace(/^(\.{1,2}\/)+/, "");
  for (const root of roots) {
    const from = bare(root).replace(/\/?$/, "/");
    if (inside === null && from !== "/" && bare(href).startsWith(from)) inside = bare(href).slice(from.length);
  }
  if (inside === null) return null;
  const [, page, hash] = /^([^#]*)(.*)$/s.exec(inside)!;
  if (hash!.startsWith("#/")) {
    const route = parseRoute(hash!);
    const viewer = /^((viewer|index)\.html|[a-z0-9_-]+\/(index\.html)?)?$/i.test(page!);
    return viewer && route.view === "exhibit" && route.src === undefined && knownSlugs.has(route.slug) ? hash! : null;
  }
  const { kind, slug, ...at } = classifyCite(`/${inside}`, knownSlugs);
  return kind === "external" ? null : routeToHash({ view: "exhibit", slug: slug!, ...at });
}

/** Is the target of this link in the library that `index` was made from? */
export function validateLink(target: LinkTarget, index: LinkIndex): boolean {
  const exhibit = index.get(target.exhibitSlug);
  if (exhibit === undefined) return false;
  if (target.noteLogicalId !== undefined) return exhibit.notes.has(target.noteLogicalId);
  if (target.objectId !== undefined) return exhibit.objects.has(target.objectId);
  if (target.rangeId !== undefined) return exhibit.sections.has(target.rangeId);
  return true;
}

// ---- In-body structured ref: the `archie:` URI ⌘K stores inside a markdown body ----
//
// The link the author inserts lives IN the note's markdown body (one source of truth — ADR-0003's
// append-only log, persisted verbatim in the history sidecar so it survives Open-zip round-trips).
// It is NOT the resolved URL: it is a structured `archie:` ref encoding a LinkTarget, rewritten to a
// real display URL only on the heads-page PROJECTION at publish (resolveLink), never in the source
// history (author-time-resolvable + publish-time-validatable + auto-updating; the
// log→projection spine). The grammar reuses resolveLink/parseNoteDeepLink with the `archie:` scheme
// as the baseUrl, so encode/resolve stay symmetric.

const ARCHIE_SCHEME = "archie:";

/** Encode a structured ref to the in-body `archie:` URI (e.g. `archie:bidar/#/a/<id>`). */
export function encodeLinkRef(target: TimedLinkTarget): string {
  return resolveLink(target, { baseUrl: ARCHIE_SCHEME });
}

/** Parse an in-body `archie:` URI back to a LinkTarget. Null if it is not a well-formed archie ref. */
export function parseLinkRef(uri: string): TimedLinkTarget | null {
  if (!uri.startsWith(ARCHIE_SCHEME)) return null;
  const rest = uri.slice(ARCHIE_SCHEME.length); // `{slug}/` or `{slug}/#/a/<id>[?xywh=]` or `{slug}/#/s/<id>`
  const hashAt = rest.indexOf("#");
  const path = hashAt === -1 ? rest : rest.slice(0, hashAt);
  const fragment = hashAt === -1 ? "" : rest.slice(hashAt);
  const exhibitSlug = path.replace(/\/+$/, "");
  if (exhibitSlug.length === 0) return null;
  // Slug hardening (security S5): reject anything outside the slug charset, so a crafted slug can't inject
  // markup/attributes when rewritten into an <a href> on the published page (defence-in-depth past DOMPurify).
  if (!/^[a-z0-9_-]+$/i.test(exhibitSlug)) return null;
  if (fragment.startsWith("#/a/")) {
    const note = parseNoteDeepLink(fragment);
    if (!note) return null;
    return {
      exhibitSlug,
      noteLogicalId: note.logicalId as LogicalId,
      ...(note.xywh !== undefined ? { xywh: note.xywh } : {}),
      ...(note.t !== undefined ? { t: note.t } : {}),
    };
  }
  if (fragment.startsWith("#/o/")) {
    const objectId = fragment.slice("#/o/".length);
    return objectId.length > 0 ? { exhibitSlug, objectId } : null;
  }
  if (fragment.startsWith("#/s/")) {
    const rangeId = fragment.slice("#/s/".length);
    return rangeId.length > 0 ? { exhibitSlug, rangeId } : null;
  }
  if (fragment.length > 0) return null; // unknown fragment shape
  return { exhibitSlug };
}

export interface RewriteOptions {
  /** Project a (valid) target to its published display URL — e.g. (t) => resolveLink(t, { baseUrl }). */
  resolve: (target: TimedLinkTarget) => string;
  /** Optional existence check — e.g. (t) => validateLink(t, index). Failing refs degrade to plain text. */
  validate?: (target: LinkTarget) => boolean;
}

export interface RewriteResult {
  md: string;
  /** Refs that failed validation (or were malformed) — surfaced as publish-time warnings. */
  broken: LinkTarget[];
}

/** The `?…` part of a ref: a region or a time in the target. */
const QUERY_RE = /\?.*$/;

// `[text](archie:...)` — the ref body is everything up to the closing paren (no spaces/parens).
const ARCHIE_LINK_RE = /\[([^\]]*)\]\((archie:[^)\s]+)\)/g;

/**
 * Rewrite in-body `archie:` links to published display URLs (the heads-page projection step).
 * Valid refs → `[text](resolvedUrl)`; broken/malformed refs degrade to plain `text` (honest, never a
 * dead href) and are reported. The history sidecar is NOT run through this — it is the canonical
 * source the log round-trips through, so its raw `archie:` refs are preserved.
 */
export function rewriteArchieLinks(md: string, opts: RewriteOptions): RewriteResult {
  const broken: LinkTarget[] = [];
  const out = md.replace(ARCHIE_LINK_RE, (_m, text: string, uri: string) => {
    const target = parseLinkRef(uri);
    if (!target) return text; // malformed → plain text (no broken target to report)
    if (opts.validate && !opts.validate(target)) {
      broken.push(target);
      return text; // dead target → plain text + warning
    }
    return `[${text}](${opts.resolve(target)})`;
  });
  return { md: out, broken };
}

/**
 * Structurally rewrite the {@link LinkTarget} of every well-formed in-body `archie:` link via `map`,
 * re-encoding through {@link encodeLinkRef} — the id-migration primitive (Archie-8c10, the object-id
 * five-class rewrite). UNLIKE {@link rewriteArchieLinks} (the publish PROJECTION, which resolves refs
 * to display URLs and DEGRADES broken ones to plain text), this preserves the body EXACTLY except for
 * the mapped refs: a malformed `archie:` link, or one `map` returns unchanged (re-encodes to the same
 * uri), is left byte-identical — a migration must never eat or reshape a link it isn't remapping.
 * Locating the `[text](archie:…)` token uses the SAME `ARCHIE_LINK_RE` grammar this module owns; the id
 * itself is only ever touched through parse → map → encode, never a regex over the id (the class-3 rule).
 */
export function remapArchieRefs(md: string, map: (target: TimedLinkTarget) => TimedLinkTarget): string {
  if (typeof md !== "string" || md.length === 0) return md ?? "";
  return md.replace(ARCHIE_LINK_RE, (whole, text: string, uri: string) => {
    const target = parseLinkRef(uri);
    if (!target) return whole; // malformed → leave the original link untouched
    const next = map(target);
    if (next === target) return whole; // not remapped, so not re-encoded: a hand-written form stays as it is
    // Another slug only: the rest stays as somebody typed it, so that the way back gives the same text.
    const { exhibitSlug, ...place } = next, { exhibitSlug: old, ...was } = target;
    const keys = new Set([...Object.keys(place), ...Object.keys(was)]) as Set<keyof typeof was>;
    if ([...keys].every((k) => place[k] === was[k])) return `[${text}](${ARCHIE_SCHEME}${exhibitSlug}${uri.slice(ARCHIE_SCHEME.length + old.length)})`;
    // The `?…` part is a place in the target. Unless the map changed that, keep it as it was written.
    const encoded = encodeLinkRef(next);
    const nextUri = next.xywh === target.xywh && next.t === target.t ? encoded.replace(QUERY_RE, "") + (uri.match(QUERY_RE)?.[0] ?? "") : encoded;
    return nextUri === uri ? whole : `[${text}](${nextUri})`;
  });
}
