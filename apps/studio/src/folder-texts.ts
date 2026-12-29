// What Archie says about the files in a person's folder, after a save or a site. What it says of a site alone is
// site-folder-texts.ts.
// Apart from export-surface.ts, because the save to a folder is part of the start of Studio: from there these
// sentences would bring the sizes and prices of every destination into the first download (22 KB).
import type { LeftExhibit } from "@render/core";

/** "a, b, c and 4 more". */
export const someOf = (names: readonly string[]): string => {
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
/** After an exhibit or an item went from the folder: the files at its old place that are the author's. */
export const staysText = (paths: readonly string[], folder = "your library"): string =>
  `${paths.length === 1 ? "This file stays" : "These files stay"} in the folder “${folder}”, because Archie did not make ${paths.length === 1 ? "it" : "them"}: ${someOf(paths)}.`;

/** Archie's own files, which the author had changed. The author can want their version back, so they must know. */
export const changedText = (paths: readonly string[], folder?: string): string =>
  `${folder ? `In the folder “${folder}” you` : "You"} had changed ${someOf(paths)}. Archie wrote ${paths.length === 1 ? "it" : "them"} again, because an old file can show what you deleted. To keep your version of a picture, add it to your library.`;
