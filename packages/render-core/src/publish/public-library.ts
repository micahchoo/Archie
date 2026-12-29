// The library as visitors get it: without the items that the author hides (`AObject.hidden`).
//
// One place decides it. What comes after gets a library in which those items were never there, so no writer of a page,
// an index or a file has to ask, and a new kind of file cannot forget to. `presentLog` does the same for the history.
import type { AObject, Exhibit, Library } from "../model/model.js";
import type { AnnotationLog, AnnotationRecord } from "../wadm/types.js";
import type { LogLookup } from "./site.js";
import { ASSET_PREFIX } from "./asset-prefix.js";
import { thumbFileName } from "./thumb-name.js";
import { canvasIdFor, rebaseCanvasId } from "../iiif/canvasid.js";
import { headsByLogicalId } from "../spine/heads.js";
import { targetSource } from "../spine/serialize.js";

/** A link or a picture in a text that visitors read, which leads to a hidden item. The copy has its words only. */
export interface HiddenLink {
  /** Absent for a text of the library itself. */
  exhibitSlug?: string;
  in: "library" | "exhibit" | "item" | "section" | "reading" | "note";
  /** The title of that; for a note, of its exhibit. */
  name: string;
  /** The words of the link, or its address when it has none. */
  text: string;
}

/** What the author has to know before a publish. */
export interface HiddenReport {
  items: { exhibitSlug: string; objectId: string; label: string }[];
  links: HiddenLink[];
  /** Sections about a hidden item. They keep their words. */
  sections: { exhibitSlug: string; sectionId: string; title: string }[];
  /** Exhibits with items, all of them hidden. */
  empty: { slug: string; title: string }[];
}

export interface PublicLibrary {
  library: Library;
  /** The notes, by the id of the exhibit. A note that came from a hidden item still has its earlier versions, because
   *  its address counts them: only `presentLog` makes these fit for the public. */
  getLog: LogLookup;
  hidden: HiddenReport;
}

/** The files that an item has in a published exhibit, by name. */
function filesOf(o: AObject): string[] {
  const names = [o.source, o.thumbnail].flatMap((ref) => /\/assets(?:-thumb)?\/([^/?#]+)$/.exec(ref ?? "")?.[1] ?? []);
  return [...names.flatMap((name) => [name, thumbFileName(name), `${name}_files`]), `${o.id}_files`, ...(o.originalName ? [o.originalName] : [])];
}
/** Where a picture on another server is, without what a IIIF address asks of it. */
const remoteOf = (o: AObject): string[] => (o.source && !o.source.startsWith(ASSET_PREFIX) ? [o.source.replace(/\/info\.json$/, "")] : []);

/** The step before a name in an address of an item, a note or a file. See `route.ts`, `link.ts` and `site.ts`. */
const BEFORE_A_NAME = new Set(["o", "a", "canvas", "assets", "assets-thumb", "assets-original", "annotations", "history"]);
const decoded = (part: string): string => { try { return decodeURIComponent(part); } catch { return part; } };

/** `gone`: by exhibit, the ids and file names that only hidden items have. `remote`: the same for other servers. */
function leadsToHidden(url: string, gone: ReadonlyMap<string, ReadonlySet<string>>, remote: readonly string[]): boolean {
  if (remote.some((from) => url === from || url.startsWith(`${from}/`))) return true;
  const parts = url.replace(/[.,;:!?]+$/, "").split(/[/#:?&=]+/).map(decoded);
  return parts.some((slug, i) => {
    const names = gone.get(slug);
    return names !== undefined && parts.slice(i + 1, i + 5).some((part, j) => {
      const anchor = /^(?:object|note)-(.+)$/.exec(part)?.[1];
      if (anchor !== undefined && names.has(anchor)) return true;
      return (BEFORE_A_NAME.has(parts[i + j]!) && j > 0 && names.has(part.replace(/\.json$/, ""))) || (part.endsWith("_files") && names.has(part));
    });
  });
}

const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s[^)]*)?\)/g;
const LINK = /(?<!!)\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s[^)]*)?\)/g;
const BARE = /[^\s"'()<>[\]]+/g;

/** `value` with each text in it changed. What does not change stays the same object. */
function mapTexts<T>(value: T, change: (text: string) => string): T {
  if (typeof value === "string") return change(value) as T;
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) {
    const next = value.map((v) => mapTexts(v, change));
    return next.some((v, i) => v !== value[i]) ? next as T : value;
  }
  const next = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapTexts(v, change)]));
  return Object.entries(value).some(([k, v]) => next[k] !== v) ? next as T : value;
}

export function publicLibrary(library: Library, getLog: LogLookup): PublicLibrary {
  const report: HiddenReport = { items: [], links: [], sections: [], empty: [] };
  if (!library.exhibits.some((e) => e.objects.some((o) => o.hidden))) return { library, getLog, hidden: report };

  const gone = new Map<string, ReadonlySet<string>>();
  const logs = new Map<string, AnnotationLog>();
  for (const { id, slug, title, objects } of library.exhibits) {
    const away = objects.filter((o) => o.hidden), shown = objects.filter((o) => !o.hidden);
    if (away.length === 0) continue;
    report.items.push(...away.map((o) => ({ exhibitSlug: slug, objectId: o.id, label: o.label })));
    if (shown.length === 0) report.empty.push({ slug, title });
    const names = new Set(away.flatMap(filesOf));
    for (const name of shown.flatMap(filesOf)) names.delete(name);
    const ids = new Set<string>(away.map((o) => o.id)), canvases = new Set([...ids].map((o) => canvasIdFor("", slug, o)));
    const isAway = (note: AnnotationRecord) => canvases.has(rebaseCanvasId(targetSource(note), "", slug, (o) => ids.has(o)).split("#")[0]!);
    const log = getLog(id), notes = new Set<string>();
    for (const [note, heads] of headsByLogicalId(log)) if (heads.length > 0 && heads.every(isAway)) notes.add(note);
    logs.set(id, notes.size > 0 ? log.filter((r) => !notes.has(r.logicalId)) : log);
    gone.set(slug, new Set([...ids, ...names, ...notes]));
  }
  const kept = new Set(library.exhibits.flatMap((e) => e.objects.filter((o) => !o.hidden).flatMap(remoteOf)));
  const remote = library.exhibits.flatMap((e) => e.objects.filter((o) => o.hidden).flatMap(remoteOf)).filter((from) => !kept.has(from));

  /** Links to a hidden item become their words. `slug`: a text in an exhibit can name its files without it. */
  const inText = (slug: string | undefined, tell: (words: string) => void) => (text: string): string => {
    const isGone = (url: string) => leadsToHidden(url, gone, remote) || (slug !== undefined && /^\/?assets/.test(url) && leadsToHidden(`${slug}/${url}`, gone, remote));
    const words = (whole: string, label: string, url: string) => { if (!isGone(url)) return whole; tell(label || url); return label; };
    if (!text.includes("/")) return text;
    return text.replace(IMAGE, words).replace(LINK, words).replace(BARE, (word) => { if (!word.includes("/") || !isGone(word)) return word; tell(word); return ""; });
  };
  const silent = () => {};

  const { exhibits, ...ofLibrary } = library;
  const top = mapTexts(ofLibrary, inText(undefined, (text) => report.links.push({ in: "library", name: library.title ?? "", text })));
  const shownExhibits = exhibits.map((exhibit): Exhibit => {
    const { slug } = exhibit;
    const { objects, sections, readings, cover, ...own } = exhibit;
    const cleaned = <T>(value: T, where: HiddenLink["in"], name: string): T => mapTexts(value, inText(slug, (text) => report.links.push({ exhibitSlug: slug, in: where, name, text })));
    const chosen = cover && inText(slug, silent)(cover);
    const away = new Set<string>(objects.flatMap((o) => (o.hidden ? o.id : [])));
    const next: Exhibit = {
      ...cleaned(own, "exhibit", exhibit.title),
      ...(chosen ? { cover: chosen } : {}),
      objects: objects.filter((o) => !o.hidden).map((o) => cleaned(o, "item", o.label)),
      ...(sections ? { sections: sections.map((s) => {
        const { start: _place, ...words } = s;
        if (away.has(s.objectId)) report.sections.push({ exhibitSlug: slug, sectionId: s.id, title: s.title });
        return cleaned(away.has(s.objectId) ? { ...words, objectId: "" } : s, "section", s.title);
      }) } : {}),
      ...(readings ? { readings: readings.map((r) => cleaned(r, "reading", r.name)) } : {}),
    };
    const log = logs.get(exhibit.id) ?? getLog(exhibit.id);
    const now = new Set([...headsByLogicalId(log).values()].flat().filter((r) => !r.deleted));
    logs.set(exhibit.id, log.map((r) => {
      const body = now.has(r) ? cleaned(r.body, "note", exhibit.title) : mapTexts(r.body, inText(slug, silent));
      return body === r.body || body === undefined ? r : { ...r, body };
    }));
    return next;
  });
  return { library: { ...top, exhibits: shownExhibits }, getLog: (id) => logs.get(id) ?? getLog(id), hidden: report };
}
