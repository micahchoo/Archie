// The library as visitors get it: without the items that the author hides (`AObject.hidden`), and without what the
// author's files were on disk (`AObject.fileName`, `AObject.asAdded`).
//
// One place decides it. What comes after gets a library in which those items were never there, so no writer of a page,
// an index or a file has to ask, and a new kind of file cannot forget to. `presentLog` does the same for the history.
import type { AObject, Exhibit, Library } from "../model/model.js";
import type { AnnotationLog, AnnotationRecord } from "../wadm/types.js";
import type { LogLookup } from "./site.js";
import type { SectionLog } from "../spine/structure.js";
import { hiddenNames, mapTexts, withoutHiddenLinks } from "./hidden-links.js";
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
  /** The notes, by the id of the exhibit. Versions from when a note was on a hidden item are not there; the others keep
   *  their numbers, because these are in citations. */
  getLog: LogLookup;
  /** The history of the sections of an exhibit, for a copy that has it. */
  sectionsOf: (slug: string, log: SectionLog) => SectionLog;
  hidden: HiddenReport;
}

/** The log without some versions. What came after one of these comes after the version before it. */
function withoutVersions(log: AnnotationLog, isOut: (r: AnnotationRecord) => boolean): AnnotationLog {
  const out = new Map(log.filter(isOut).map((r) => [r.rev, r]));
  if (out.size === 0) return log;
  const before = (rev: AnnotationRecord["parent"]): AnnotationRecord["parent"] => { let at = rev; while (at !== null && out.has(at)) at = out.get(at)!.parent; return at; };
  return log.filter((r) => !out.has(r.rev)).map(({ mergeParents, ...r }) => {
    const others = mergeParents?.filter((rev) => !out.has(rev));
    return { ...r, parent: before(r.parent), ...(others && others.length > 0 ? { mergeParents: others } : {}) };
  });
}

function withoutFileNames(library: Library): Library {
  if (!library.exhibits.some((e) => e.objects.some((o) => o.fileName !== undefined || o.asAdded !== undefined))) return library;
  return { ...library, exhibits: library.exhibits.map((e) => ({ ...e, objects: e.objects.map(({ fileName: _authorOnly, asAdded: _too, ...o }) => o) })) };
}

export function publicLibrary(whole: Library, getLog: LogLookup): PublicLibrary {
  const library = withoutFileNames(whole);
  const report: HiddenReport = { items: [], links: [], sections: [], empty: [] };
  if (!library.exhibits.some((e) => e.objects.some((o) => o.hidden))) return { library, getLog, sectionsOf: (_, log) => log, hidden: report };

  const logs = new Map<string, AnnotationLog>();
  const found = library.exhibits.map(({ id, slug, title, objects }) => {
    const away = objects.filter((o) => o.hidden), notesOn = new Set<string>();
    if (away.length === 0) return { slug, objects, notesOn: [] };
    report.items.push(...away.map((o) => ({ exhibitSlug: slug, objectId: o.id, label: o.label })));
    if (away.length === objects.length) report.empty.push({ slug, title });
    const ids = new Set<string>(away.map((o) => o.id)), canvases = new Set([...ids].map((o) => canvasIdFor("", slug, o)));
    const isAway = (note: AnnotationRecord) => canvases.has(rebaseCanvasId(targetSource(note), "", slug, (o) => ids.has(o)).split("#")[0]!);
    const log = getLog(id);
    for (const [note, heads] of headsByLogicalId(log)) if (heads.length > 0 && heads.every(isAway)) notesOn.add(note);
    logs.set(id, withoutVersions(log, (r) => notesOn.has(r.logicalId) || isAway(r)));
    return { slug, objects, notesOn: [...notesOn] };
  });
  const inText = withoutHiddenLinks(hiddenNames(found)!);

  const { exhibits, ...ofLibrary } = library;
  const top = mapTexts(ofLibrary, inText(undefined, (text) => report.links.push({ in: "library", name: library.title ?? "", text })));
  const shownExhibits = exhibits.map((exhibit): Exhibit => {
    const { slug } = exhibit;
    const { objects, sections, readings, cover, coverItem, ...own } = exhibit;
    const cleaned = <T>(value: T, where: HiddenLink["in"], name: string): T => mapTexts(value, inText(slug, (text) => report.links.push({ exhibitSlug: slug, in: where, name, text })));
    const chosen = cover && inText(slug)(cover);
    const away = new Set<string>(objects.flatMap((o) => (o.hidden ? o.id : [])));
    const next: Exhibit = {
      ...cleaned(own, "exhibit", exhibit.title),
      ...(chosen ? { cover: chosen } : {}),
      ...(coverItem !== undefined && !away.has(coverItem) ? { coverItem } : {}),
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
      const body = now.has(r) ? cleaned(r.body, "note", exhibit.title) : mapTexts(r.body, inText(slug));
      return body === r.body || body === undefined ? r : { ...r, body };
    }));
    return next;
  });
  const sectionsOf = (slug: string, log: SectionLog): SectionLog => {
    const away = new Set<string>(exhibits.find((e) => e.slug === slug)?.objects.flatMap((o) => (o.hidden ? o.id : [])));
    return log.map((record) => {
      const { start: _place, ...rest } = record;
      return mapTexts(away.has(record.objectId) ? { ...rest, objectId: "" } : record, inText(slug));
    });
  };
  return { library: { ...top, exhibits: shownExhibits }, getLog: (id) => logs.get(id) ?? getLog(id), sectionsOf, hidden: report };
}
