// What Archie says about hidden items beside the button, and before and after a publish. Apart from hidden-items.ts, because
// the first page needs none of it. The two warnings at the top of that file count here too.
import type { HiddenReport, LeftLink } from "@render/core";

/** Beside the button, before the first press. */
export const WHAT_HIDE_DOES = "Visitors do not get its picture, its details or its notes. Your words about it in other places stay, such as the title of the exhibit. You keep all of it here, and in a working copy. What you published before has it until you publish there again. GitHub keeps older versions even then.";
/** Before an update on GitHub, of a library with hidden items. */
export const GITHUB_KEEPS_HIDDEN = "If a hidden item was on this site before, GitHub keeps it in the repository's history. This publish does not take it out of there.";
/** After it. */
export const GITHUB_KEEPS_OLD = "Your hidden items are not on the site. If they were there before, GitHub still has them in the repository's history.";

const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
/** Up to three, and how many more. */
const some = (all: readonly string[]) => (all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all.at(-1)}` : all.join(""));

/** In the publish window. Each of these is null when there is nothing to say. `among`: above a list that has
 *  copies with everything too. */
export function hiddenStayText({ items }: HiddenReport, among = false): string | null {
  if (items.length === 0) return null;
  const one = items.length === 1;
  return among ? `${count(items.length, "hidden item")} ${one ? "is" : "are"} not in the copies for visitors.`
    : `${count(items.length, "hidden item")} ${one ? "stays" : "stay"} here: visitors do not get ${one ? "its picture, its" : "their pictures, their"} details or ${one ? "its" : "their"} notes.`;
}
type SectionsAbout = Pick<HiddenReport, "sections">;
interface TellsOfItems { slug: string; objects: readonly { id: string; hidden?: true | undefined }[]; sections?: readonly { id: string; title: string; objectId: string }[] | undefined }
/** What `publicLibrary` finds, without a copy of the library: for the moment of hiding. `of`: only about these items. */
export function sectionsAboutHidden(exhibits: readonly TellsOfItems[], of: (slug: string, id: string) => boolean = () => true): HiddenReport["sections"] {
  return exhibits.flatMap(({ slug, objects, sections = [] }) => {
    const away = new Set(objects.flatMap((o) => (o.hidden && of(slug, o.id) ? o.id : [])));
    return sections.filter((s) => away.has(s.objectId)).map((s) => ({ exhibitSlug: slug, sectionId: s.id, title: s.title }));
  });
}
export function sectionsStayText({ sections }: SectionsAbout): string | null {
  if (sections.length === 0) return null;
  const one = sections.length === 1;
  return `${count(sections.length, "section")} ${one ? "is" : "are"} about a hidden item. Visitors still read ${one ? "its" : "their"} title and text: ${some(sections.map((s) => `“${s.title || "Untitled"}”`))}.`;
}
/** One short line, and each link for who opens it. */
export function lostLinksText({ links }: HiddenReport): { says: string; links: string[] } | null {
  if (links.length === 0) return null;
  return { says: `${count(links.length, "link")} to ${links.length === 1 ? "a hidden item becomes" : "hidden items become"} plain text.`, links: links.map((l) => `“${l.text}” in “${l.name}”`) };
}
/** The same for the links to exhibits that are not in the copy. */
export function leftLinksText(links: readonly LeftLink[]): { says: string; links: string[] } | null {
  if (links.length === 0) return null;
  return { says: `${count(links.length, "link")} to ${links.length === 1 ? "an exhibit that is" : "exhibits that are"} not in the copy ${links.length === 1 ? "becomes" : "become"} plain text.`, links: links.map((l) => `“${l.text}” in “${l.name}”`) };
}
export function emptyExhibitsText({ empty }: HiddenReport): string | null {
  if (empty.length === 0) return null;
  const one = empty.length === 1;
  return `${some(empty.map((e) => `“${e.title}”`))} ${one ? "goes" : "go"} online without any item, because all of ${one ? "its" : "their"} items are hidden.`;
}
/** `unseen`: all the exhibits, when each is hidden from the public gallery. */
export function emptyGalleryText(unseen: readonly { title: string }[]): string | null {
  if (unseen.length === 0) return null;
  const why = unseen.length === 1 ? `“${unseen[0]!.title}” is hidden from the public gallery. Visitors need the direct link to it.` : `all ${unseen.length} are hidden from the public gallery. Visitors need the direct links to them. You can change this on the About page of each exhibit.`;
  return `The first page shows no exhibit, because ${why}`;
}
/** The author's name is on the notes, and an author who gave it for colleagues does not know that visitors see it. */
export function namesText(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  return `Visitors see the ${names.length === 1 ? "name" : "names"} ${some(names.map((n) => `“${n}”`))} under notes. Your own name comes from “Your name” in Library details. If you empty it, a note keeps the name that it has until you change its words.`;
}
/** Beside a deposit, before it is made. */
export function depositLeavesOutText({ items }: HiddenReport): string | null {
  return items.length === 0 ? null : `Archives show what they get, so your ${count(items.length, "hidden item")} ${items.length === 1 ? "is" : "are"} not in this copy.`;
}
/** Beside a working copy, before it is made: it holds everything, and people put such files on the web. */
export function stillHasThemText({ items }: HiddenReport): string | null {
  return items.length === 0 ? null : `This copy has your ${count(items.length, "hidden item")} too. Give it only to people who may see ${items.length === 1 ? "it" : "them"}, and do not put it on a website.`;
}
