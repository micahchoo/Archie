// What Archie says about the folder of a website, before it goes online. Apart from folder-texts.ts, which is part of the
// start of Studio.
import type { LeftExhibit } from "@render/core";
import type { LikeSite } from "./folder-place.js";
import { someOf } from "./folder-texts.js";

/** What the finished screen says of exhibits that the library has not at the address of their folder. One that is gone from
 *  the library stays, because only the author can say that it must go. One that has another address now stays when its new
 *  folder is not complete, or when a page in the old one is not as Archie left it. */
export function leftExhibitsText(left: readonly LeftExhibit[], before: string): string {
  const moved = left.filter((e) => e.now), gone = left.filter((e) => !e.now);
  return [gone.length > 0 ? goneText(gone, before) : [], moved.length > 0 ? movedText(moved, before) : []].flat().join(" ");
}
function goneText(gone: readonly LeftExhibit[], before: string): string {
  if (gone.length === 1) return `This folder still has “${gone[0]!.title}”, which is not in your library any more. Delete the folder ${gone[0]!.slug} before you ${before}.`;
  return `This folder still has ${listed(gone.map((e) => `“${e.title}” (folder ${e.slug})`))}. They are not in your library any more. Delete their folders before you ${before}.`;
}
function movedText(moved: readonly LeftExhibit[], before: string): string {
  if (moved.length === 1) return `“${moved[0]!.now!.title}” has the address ${moved[0]!.now!.slug} now, but its old folder ${moved[0]!.slug} is still here, so visitors can find it at the old address too. If you don't want that, delete the folder ${moved[0]!.slug} before you ${before}.`;
  return `These exhibits have a new address, but their old folders are still here, so visitors can find them at the old address too: ${listed(moved.map((e) => `“${e.now!.title}” (old folder ${e.slug})`))}. If you don't want that, delete the old folders before you ${before}.`;
}
/** At most three, and how many more. */
function listed(names: readonly string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

/** Files among Archie's own that it cannot tell from the author's. They can be private, and go online with the rest. */
export const unprovenText = (paths: readonly string[], before: string): string =>
  `${paths.length === 1 ? "This file stays" : "These files stay"} in the folder, because Archie can't tell if it made ${paths.length === 1 ? "it" : "them"}: ${someOf(paths)}. Delete what nobody should see before you ${before}.`;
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
