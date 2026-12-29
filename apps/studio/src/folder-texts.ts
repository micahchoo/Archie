// What Archie says about the files in a person's folder, after a save or a site.
// Apart from export-surface.ts, because the save to a folder is part of the start of Studio: from there these
// sentences would bring the sizes and prices of every destination into the first download (22 KB).
import type { LeftExhibit } from "@render/core";
import type { LikeSite } from "./folder-place.js";

/** What the finished screen says of exhibits that are gone from the library and still in the folder of the site.
 *  Archie does not delete them: the folder is the author's. */
export function leftExhibitsText(left: readonly LeftExhibit[], before: string): string {
  if (left.length === 1) return `This folder still has “${left[0]!.title}”, which is not in your library any more. Delete the folder ${left[0]!.slug} before you ${before}.`;
  const names = left.slice(0, 3).map((e) => `“${e.title}” (folder ${e.slug})`);
  if (left.length > 3) names.push(`${left.length - 3} more`);
  return `This folder still has ${names.slice(0, -1).join(", ")} and ${names.at(-1)}. They are not in your library any more. Delete their folders before you ${before}.`;
}

/** "a, b, c and 4 more". */
const someOf = (names: readonly string[]): string => {
  const shown = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
};
/** Exhibits that Archie left out of a folder, because a folder with their name there has other files. */
export function takenFoldersText(taken: readonly LeftExhibit[], again: string): string {
  const one = taken.length === 1;
  return `${someOf(taken.map((e) => `“${e.title}”`))} ${one ? "is" : "are"} not there, because the ${one ? "folder" : "folders"} ${someOf(taken.map((e) => e.slug))} already ${one ? "has" : "have"} files that Archie did not make. Rename ${one ? "that folder" : "those folders"}, then ${again}.`;
}
/** Files that Archie needs to write and did not, because another file has the name. */
export const inTheWayText = (paths: readonly string[], again: string): string =>
  `Archie did not write ${someOf(paths)}, because ${paths.length === 1 ? "a file with that name is" : "files with those names are"} already there. Rename ${paths.length === 1 ? "it" : "them"}, then ${again}.`;
/** Files among Archie's own that it cannot tell from the author's. They can be private, and go online with the rest. */
export const unprovenText = (paths: readonly string[], before: string): string =>
  `${paths.length === 1 ? "This file stays" : "These files stay"} in the folder, because Archie can't tell if it made ${paths.length === 1 ? "it" : "them"}: ${someOf(paths)}. Delete what nobody should see before you ${before}.`;

/** After an exhibit or an item went from the folder: the files at its old place that are the author's. */
export const staysText = (paths: readonly string[], folder = "your library"): string =>
  `${paths.length === 1 ? "This file stays" : "These files stay"} in the folder “${folder}”, because Archie did not make ${paths.length === 1 ? "it" : "them"}: ${someOf(paths)}.`;

/** Archie's own files, which the author had changed. The author can want their version back, so they must know. */
export const changedText = (paths: readonly string[], folder?: string): string =>
  `${folder ? `In the folder “${folder}” you` : "You"} had changed ${someOf(paths)}. Archie wrote ${paths.length === 1 ? "it" : "them"} again, because an old file can show what you deleted. To keep your version of a picture, add it to your library.`;
/** The site went into a new folder, and the one of an older Archie is still beside it. */
export const olderSiteText = (folder: string): string =>
  `The older website in “${folder}” is still there, and it may still have what you deleted or hid. Do not put that folder online.`;
/** Beside the new website, or before it is made: a website that can be an earlier one of this library, and what it still shows. */
export function likeSiteText({ name, hidden }: LikeSite, chosen: string): string {
  const still = hidden.length === 0 ? "It can still show what you deleted or hid" : `It still shows ${someOf(hidden.map((l) => `“${l || "Untitled"}”`))}, which you hid`;
  return `“${name ?? chosen}” has a website with items of this library. ${still}. Archie can't tell if it is yours.`;
}
/** After it was left as it was. */
export const LIKE_SITE_STAYS = "So it stays as it was. Put only the new folder online.";
