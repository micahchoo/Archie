// Some exhibits of a library, for a copy that holds only these. What the others are called and where they are must not go
// along: a link to one of them would lead to an empty page, and would tell that it exists.
//
// One place decides it, as `publicLibrary` does for hidden items. What comes after gets a library that never had the
// others. The versions of a note keep their numbers, also in a copy to work on. So when that copy is joined back, the
// version that is here stays, with its link (ADR-0032).
//
// A sentence that the author wrote stays as it is, also when it says the title of another exhibit.
import type { Library } from "../model/model.js";
import type { AnnotationLog } from "../wadm/types.js";
import type { SectionLog } from "../spine/structure.js";
import type { LogLookup } from "./site.js";
import { mapLinks, mapTexts } from "./hidden-links.js";
import { headsByLogicalId } from "../spine/heads.js";

/** A link to an exhibit that the copy does not have. The copy has its words only. */
export interface LeftLink {
  /** The words of the link, or its address when it has none. */
  text: string;
  /** The title of the exhibit that it is in, or of the library. */
  name: string;
}
export interface PartOfLibrary {
  library: Library;
  getLog: LogLookup;
  /** The history of the sections of an exhibit, for a copy that has it. */
  sectionsOf: (log: SectionLog) => SectionLog;
  /** The links that visitors would see. */
  links: LeftLink[];
}

/** In the place of a link whose words are only the title of an exhibit that is not there. */
const ANOTHER = "another exhibit";
const plain = (title: string) => title.normalize("NFC").replace(/[[\]\\]/g, "").replace(/\s+/g, " ").trim().toLowerCase();

/** `slugs`: the exhibits of the copy. `roots`: addresses that this library is known by on the web. */
export function partOfLibrary(whole: Library, getLog: LogLookup, slugs: readonly string[], roots: readonly string[] = []): PartOfLibrary {
  const out = new Map(whole.exhibits.filter((e) => !slugs.includes(e.slug)).map((e) => [e.slug, plain(e.title)]));
  const titles = new Set(out.values()), links: LeftLink[] = [];
  if (out.size === 0) return { library: whole, getLog, sectionsOf: (log) => log, links };

  const bare = (url: string) => url.replace(/^https?:/i, "");
  const from = roots.filter(Boolean).map((root) => bare(root).replace(/\/*$/, "/"));
  /** The exhibit that `url` leads to, when it is one of those. `inText`: no link, so a path can be only words. */
  const goneIn = (url: string, inText: boolean): string | undefined => {
    const root = from.find((r) => bare(url).startsWith(r));
    const path = url.startsWith("archie:") ? url.slice(7) : root !== undefined ? bare(url).slice(root.length)
      : /^([a-z][a-z0-9+.-]*:|\/)/i.test(url) || (inText && !url.startsWith("#/")) ? null : url.replace(/^(\.{1,2}\/)+/, "");
    if (path === null) return undefined;
    // `letters/…` is the exhibit's own page, and `viewer.html#/letters/…` its place in the reader.
    return [/^([^/#?]+)(?:[/#?]|$)/, /^(?:[^#]*)#\/([^/?#]+)/].map((form) => form.exec(path)?.[1]).find((slug) => slug !== undefined && out.has(slug));
  };
  const inText = (name?: string) => mapLinks((words, url, isBare) => {
    const end = isBare ? /[.,;:!?]*$/.exec(url)![0] : ""; // of the sentence, not of the address
    if (goneIn(url.slice(0, url.length - end.length), isBare) === undefined) return null;
    if (name !== undefined) links.push({ text: words || url, name });
    return words && titles.has(plain(words)) ? ANOTHER : words + end;
  });

  const { exhibits, ...ofLibrary } = whole;
  const logs = new Map<string, AnnotationLog>();
  const kept = exhibits.filter((e) => !out.has(e.slug)).map((exhibit) => {
    const log = getLog(exhibit.id), now = new Set([...headsByLogicalId(log).values()].flat().filter((r) => !r.deleted));
    logs.set(exhibit.id, log.map((r) => {
      const body = mapTexts(r.body, inText(now.has(r) ? exhibit.title : undefined));
      return body === r.body || body === undefined ? r : { ...r, body };
    }));
    return mapTexts(exhibit, inText(exhibit.title));
  });
  return { library: { ...mapTexts(ofLibrary, inText(whole.title ?? "")), exhibits: kept }, getLog: (id) => logs.get(id) ?? [], sectionsOf: (log) => mapTexts(log, inText()), links };
}
