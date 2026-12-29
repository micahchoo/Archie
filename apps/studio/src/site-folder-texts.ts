// What Archie says about the folder of a website, before it goes online. Apart from folder-texts.ts, which is part of the
// start of Studio.
import type { LeftExhibit } from "@render/core";
import type { LikeSite } from "./folder-place.js";
import { someOf } from "./folder-texts.js";

/** What the finished screen says of exhibits that are gone from the library and still in the folder of the site.
 *  Archie does not delete them: the folder is the author's. */
export function leftExhibitsText(left: readonly LeftExhibit[], before: string): string {
  if (left.length === 1) return `This folder still has “${left[0]!.title}”, which is not in your library any more. Delete the folder ${left[0]!.slug} before you ${before}.`;
  const names = left.slice(0, 3).map((e) => `“${e.title}” (folder ${e.slug})`);
  if (left.length > 3) names.push(`${left.length - 3} more`);
  return `This folder still has ${names.slice(0, -1).join(", ")} and ${names.at(-1)}. They are not in your library any more. Delete their folders before you ${before}.`;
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
