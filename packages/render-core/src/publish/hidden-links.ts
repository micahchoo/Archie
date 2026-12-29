// What leads to a hidden item (`AObject.hidden`), and how a text loses it. Two places need the same answer: the library
// that is published (public-library.ts), and the reader that opens an author's own copy (shown-source.ts). The reader has
// this file in its bundle, so it holds nothing about notes and their history.
import type { AObject } from "../model/model.js";
import { ASSET_PREFIX } from "./asset-prefix.js";
import { thumbFileName } from "./thumb-name.js";

/** What only hidden items have. */
export interface HiddenNames {
  /** By the slug of the exhibit: ids of items and notes, and names of files, or what they start with (`<id>.`). */
  names: Record<string, string[]>;
  /** Where their pictures are on other servers. */
  remote: string[];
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
/** `<id>.` for each public name that a file of the item can have: `<id>.webp`, `<id>.r1.jpg`, `<id>.mp4.jpg` (public-names.ts). */
const startOf = (part: string): string => {
  const poster = part.replace(/\.jpg$/, ""), name = thumbFileName(poster) === part ? poster : part;
  return name.replace(/(?:\.r[123])?\.\w+$/, ".");
};
const decoded = (part: string): string => { try { return decodeURIComponent(part); } catch { return part; } };

/** `notesOn`: the ids of the notes that are on hidden items only. Null when no item is hidden. */
export function hiddenNames(exhibits: readonly { slug: string; objects: readonly AObject[]; notesOn: readonly string[] }[]): HiddenNames | null {
  const all = exhibits.flatMap((e) => e.objects);
  if (!all.some((o) => o.hidden)) return null;
  const names = exhibits.flatMap(({ slug, objects, notesOn }): [string, string[]][] => {
    const away = objects.filter((o) => o.hidden), files = new Set(away.flatMap(filesOf));
    const shown = new Set(objects.filter((o) => !o.hidden).flatMap(filesOf));
    for (const name of shown) files.delete(name);
    const starts = [...shown].map(startOf);
    return away.length > 0 ? [[slug, [...away.flatMap(({ id }) => (starts.includes(`${id}.`) ? id : [id, `${id}.`])), ...files, ...notesOn]]] : [];
  });
  const kept = new Set(all.filter((o) => !o.hidden).flatMap(remoteOf));
  return { names: Object.fromEntries(names), remote: [...new Set(all.filter((o) => o.hidden).flatMap(remoteOf))].filter((from) => !kept.has(from)) };
}

/** `gone`: by exhibit, the ids and file names that only hidden items have. `remote`: the same for other servers. */
function leadsToHidden(url: string, gone: ReadonlyMap<string, ReadonlySet<string>>, remote: readonly string[]): boolean {
  if (remote.some((from) => url === from || url.startsWith(`${from}/`))) return true;
  const parts = url.replace(/[.,;:!?]+$/, "").split(/[/#:?&=]+/).map(decoded);
  return parts.some((slug, i) => {
    const names = gone.get(slug);
    return names !== undefined && parts.slice(i + 1, i + 5).some((part, j) => {
      const anchor = /^(?:object|note)-(.+)$/.exec(part)?.[1];
      if (anchor !== undefined && names.has(anchor)) return true;
      const isIn = names.has(part) || names.has(startOf(part));
      return isIn && ((BEFORE_A_NAME.has(parts[i + j]!) && j > 0) || part.endsWith("_files"));
    });
  });
}

const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s[^)]*)?\)/g;
const LINK = /(?<!!)\[([^\]]*)\]\(\s*<?([^)\s>]*)>?(?:\s[^)]*)?\)/g;
const BARE = /[^\s"'()<>[\]]+/g;

/** `value` with each text in it changed. What does not change stays the same object. */
export function mapTexts<T>(value: T, change: (text: string) => string): T {
  if (typeof value === "string") return change(value) as T;
  if (typeof value !== "object" || value === null) return value;
  if (Array.isArray(value)) {
    const next = value.map((v) => mapTexts(v, change));
    return next.some((v, i) => v !== value[i]) ? next as T : value;
  }
  const next = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapTexts(v, change)]));
  return Object.entries(value).some(([k, v]) => next[k] !== v) ? next as T : value;
}

/** Gives a change of a text by its links and pictures, and its bare addresses. `words` gets what is in the brackets and the
 *  address. It gives what stays in the text, or null: all of it. */
export const mapLinks = (words: (label: string, url: string, isBare: boolean) => string | null) => (text: string): string => {
  if (!text.includes("/")) return text;
  const one = (whole: string, label: string, url: string) => words(label, url, false) ?? whole;
  return text.replace(IMAGE, one).replace(LINK, one).replace(BARE, (word) => (word.includes("/") ? words("", word, true) ?? word : word));
};

/** Gives a change of a text: links and pictures that lead to a hidden item become their words, and `tell` hears of each.
 *  `slug`: a text in an exhibit can name its files without it. */
export function withoutHiddenLinks({ names, remote }: HiddenNames): (slug: string | undefined, tell?: (words: string) => void) => (text: string) => string {
  const gone = new Map(Object.entries(names).map(([slug, all]) => [slug, new Set(all)]));
  return (slug, tell = () => {}) => (text) => {
    const isGone = (url: string) => leadsToHidden(url, gone, remote) || (slug !== undefined && /^\/?assets/.test(url) && leadsToHidden(`${slug}/${url}`, gone, remote));
    return mapLinks((label, url) => { if (!isGone(url)) return null; tell(label || url); return label; })(text);
  };
}
