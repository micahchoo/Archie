// Items that have no file in the library: a map, a picture from a IIIF server, a film behind a link. No copy holds them, and
// the one file to read does not even ask for them (`isRemoteSource` in the reader). Export promises "They need no
// internet", so the author has to hear of these before the copy, and not in front of a class.
//
// Archie does not take map tiles along: the rules of the tile servers do not allow it.
// https://operations.osmfoundation.org/policies/tiles/ ("Bulk downloading", "offline use")
import type { Exhibit } from "@render/core";
import { isAsset } from "./asset-store.js";

export interface Elsewhere { slug: string; label: string; kind: "map" | "picture" | "recording"; /** The titles of the sections that show it. */ sections: string[] }

export function elsewhereIn(exhibits: readonly Pick<Exhibit, "slug" | "objects" | "sections">[]): Elsewhere[] {
  return exhibits.flatMap(({ slug, objects, sections = [] }) => objects.filter((o) => !isAsset(o.source) && !/^(data|blob):/i.test(o.source)).map((o) => ({
    slug, label: o.label,
    kind: typeof o.tileSource === "object" && o.tileSource.kind === "xyz" ? "map" : o.mediaType === "sound" || o.mediaType === "video" ? "recording" : "picture",
    sections: sections.filter((s) => s.objectId === o.id).map((s) => s.title || "Untitled"),
  })));
}

const and = (all: readonly string[]) => (all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join(""));
const few = (all: readonly string[]) => and(all.length > 3 ? [...all.slice(0, 3), `${(all.length - 3).toLocaleString()} more`] : all);
const nameOf = ({ kind, label, sections }: Elsewhere) => `the ${kind} “${label}”${sections.length > 0 ? ` (section${sections.length === 1 ? "" : "s"} ${few(sections.map((s) => `“${s}”`))})` : ""}`;

/** Before a copy. */
export function elsewhereText(items: readonly Elsewhere[]): string | null {
  if (items.length === 0) return null;
  const one = items.length === 1, it = one ? "it" : "them", names = few(items.map(nameOf));
  const what = one ? `${names[0]!.toUpperCase()}${names.slice(1)} is on another server, so no copy holds it.` : `${items.length.toLocaleString()} items are on other servers, so no copy holds them: ${names}.`;
  const maps = items.filter((i) => i.kind === "map").length, others = items.length - maps;
  const add = [...(maps > 0 ? [`${maps === 1 ? "a picture of the map, with its credit," : "pictures of the maps, with their credit,"}`] : []), ...(others > 0 ? [maps > 0 ? "the other files themselves," : one ? "the file itself" : "the files themselves"] : [])].join(" and ");
  const inSections = items.flatMap((i) => i.sections).length === 0 ? "" : one ? ` Then choose that ${maps ? "picture" : "file"} in the section${items[0]!.sections.length === 1 ? "" : "s"}.` : " Then choose those in the sections.";
  return `${what} The one file to read never shows ${it}. The other copies show ${it} only with internet. To have ${it} in a copy, add ${add} from your computer.${inSections}`;
}
/** After it. */
export function notInText(items: readonly Elsewhere[], copy: "one-file" | "other"): string | null {
  if (items.length === 0) return null;
  const one = items.length === 1;
  return `Not in this ${copy === "one-file" ? "file" : "copy"}: ${few(items.map(nameOf))}. ${one ? "It is on another server" : "They are on other servers"}, ${copy === "one-file" ? `and this file never shows ${one ? "it" : "them"}, also with internet` : `so people see ${one ? "it" : "them"} only with internet`}.`;
}
