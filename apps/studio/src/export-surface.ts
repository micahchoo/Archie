// The export surface's option set (Archie-c367) — ONE FLOW, the probe's recommendation pre-selected.
//
// This module is the whole decision layer of the publish surface, kept OUT of Publish.svelte so it can
// be driven headlessly: given an `ArchiveProbe` (Archie-7280) and the tier the author currently has
// selected, it returns the rows to draw, which one is pre-selected, and what each unavailable row says
// about itself.
//
// THE ONE RULE THIS FILE EXISTS TO ENFORCE, from the ticket's DECIDED block:
//
//   "An unavailable destination is GREYED WITH ITS REASON, never silently swapped."
//
// The defect that decided it: "To a local folder" silently downloaded a .zip when the browser could not
// pick a folder, so on Firefox and Safari two buttons produced the identical file and the author was
// never told why. So `rowsFor` returns EVERY destination, always, in a stable order — an unavailable one
// comes back with `available: false` and the verdict's own reason string, and there is no code path
// anywhere in this module that substitutes one destination for another. `chooseInitial` will not
// pre-select an unavailable row, and `isPublishable` refuses rather than falling back.
//
// PURE — no DOM, no fs, no probe. The caller (Publish.svelte) owns the probing; `archive-inventory.ts`
// owns turning a library into the probe's input.

import { MAX_MASTER_DIM, type LeftExhibit } from "@render/core";
import {
  humanBytes,
  OBJECT_STORAGE_PRICING,
  type ArchiveProbe,
  type DestinationId,
  type DestinationVerdict,
  type QualityTier,
} from "./archive-probe.js";

// ---------------------------------------------------------------------------------------------
// Copy
// ---------------------------------------------------------------------------------------------

/** The destination names, in the reader's words. Deliberately concrete nouns rather than verbs: the
 *  row answers "where does it go", and the single Publish button below carries the action. */
export const DESTINATION_LABEL: Readonly<Record<DestinationId, string>> = {
  "github-pages": "GitHub Pages",
  "object-storage": "Object storage",
  folder: "A folder on this computer",
  zip: "One .zip file",
};

/** What each destination IS, one line, stated as a fact rather than a pitch. Shown under the label on
 *  every row — available or not — because a greyed row still has to explain what the author is missing. */
export const DESTINATION_BLURB: Readonly<Record<DestinationId, string>> = {
  "github-pages": "A free website from GitHub, a company that keeps files for people. Archie sends the site there. You need a GitHub account; the next screen helps you to sign in or to make one.",
  "object-storage": `For people who already rent storage. It has no size limit. Archie writes the files and gives you the command that uploads them — ${OBJECT_STORAGE_PRICING.label} charges nothing to serve them.`,
  folder: "The finished website as files, with no account needed. It is online when you, or somebody who helps you, put the folder on a web host.",
  zip: "One file holding the whole library. Keep it, or send it to someone.",
};

/** GitHub sign-in cannot run in a browser tab, so there the row says what the author needs first. */
const GITHUB_PAGES_BLURB_IN_BROWSER =
  "A free website from GitHub, a company that keeps files for people. Archie sends the site there. You need a GitHub account and an access token, which is a code that lets Archie in. The next screen shows how to get both. The desktop app needs only the account.";

/** The quality tiers, as a fact about the bytes rather than a quality judgement. Archie-4b0a decided the
 *  tier is chosen at publish time; this is the copy for the control. */
export const TIER_LABEL: Readonly<Record<QualityTier, string>> = {
  archival: "Full quality: every picture as large as Archie keeps it",
  web: "Web quality: smaller pictures and recordings",
};
export const TIER_BLURB: Readonly<Record<QualityTier, string>> = {
  archival: `Visitors can zoom in as far as you can. Archie keeps a picture at up to ${MAX_MASTER_DIM.toLocaleString("en-US")} pixels on its longest side, and makes a larger one smaller when you add it. Recordings go as you made them.`,
  web: "Images resized to 2,400 px across and audio compressed. Notes stay on the right spot. Your original files stay on your disk either way.",
};

// ---------------------------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------------------------

/** One destination as the surface draws it: a radio, a name, a blurb, the numbers, and — when the
 *  destination cannot be reached — the reason, in the author's own numbers. */
export interface DestinationRow {
  id: DestinationId;
  label: string;
  blurb: string;
  /** False ⇒ greyed. The row is STILL RETURNED and still drawn; see this file's header. */
  available: boolean;
  /** The verdict's own sentence. When `available` is false this is the refusal; when true it is the
   *  fact to state beside the option. Empty only while the library is being measured. */
  reason: string;
  /** Its price or its upload time, where it has one. */
  facts: string;
  /** True on the one row the probe recommends at THIS tier. */
  recommended: boolean;
}

/** Stable draw order. What most people can use comes first; rented storage is for the few who have it. Fixed rather than sorted by fit: a list that re-orders itself when the
 *  tier changes makes the author re-find the row they were looking at. */
export const ROW_ORDER: readonly DestinationId[] = ["github-pages", "folder", "object-storage", "zip"];

const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;

/** Appears only where the probe computed one (GitHub Pages), and only when it is long enough to be worth
 *  saying; a 20-second upload does not need a warning. */
const uploadTime = (v: DestinationVerdict): string =>
  (v.estimatedUploadMinutes ?? 0) >= 2 ? `about ${Math.round(v.estimatedUploadMinutes!)} minutes to upload` : "";

/** "900 MB · 2,780 files · about 35 minutes to upload" — for a surface with ONE destination. */
export function factsFor(v: DestinationVerdict): string {
  return [humanBytes(v.estimatedBytes), plural(v.estimatedFiles, "file"), uploadTime(v)].filter(Boolean).join(" · ");
}

/** What sets this destination apart from the others. The size is the same for all of them, so it is above
 *  the list, once. */
function rowFacts(v: DestinationVerdict): string {
  const cost = v.estimatedMonthlyCostUsd;
  if (cost !== undefined) return cost > 0 ? `About $${cost.toFixed(2)} a month` : "Free at this size";
  const time = uploadTime(v);
  return time && time[0]!.toUpperCase() + time.slice(1);
}

/**
 * Every destination row for the given tier, in `ROW_ORDER`.
 *
 * The probe emits one verdict per (destination × tier); this picks the column the quality control is on.
 * A tier switch therefore re-states every number on every row — which is the ticket's "differences
 * between destinations are stated as FACTS, not offered as choices", applied to the tier as well.
 */
export function rowsFor(probe: ArchiveProbe | null, tier: QualityTier, { desktop }: { desktop: boolean }): DestinationRow[] {
  const recommended = probe?.recommendation;
  return ROW_ORDER.map((id) => {
    const blurb = id === "github-pages" && !desktop ? GITHUB_PAGES_BLURB_IN_BROWSER : DESTINATION_BLURB[id];
    const v = probe?.destinations.find((d) => d.destination === id && d.tier === tier);
    if (!v) {
      // No probe yet: the rows are on screen already, so that nothing jumps when the numbers arrive.
      // With a probe this is unreachable against `probeArchive`, which emits all four × both tiers. Stated rather than
      // silently dropping the row: a missing row is exactly the disappearance this ticket forbids.
      return {
        id,
        label: DESTINATION_LABEL[id],
        blurb,
        available: false,
        reason: probe ? "Archie could not work out whether this one fits." : "",
        facts: "",
        recommended: false,
      };
    }
    return {
      id,
      label: DESTINATION_LABEL[id],
      blurb,
      available: v.fits,
      reason: v.reason,
      facts: rowFacts(v),
      recommended: recommended?.destination === id && recommended.tier === tier,
    };
  });
}

/**
 * The (destination, tier) pair the surface opens on — the probe's recommendation, confirmed rather than
 * re-posed.
 *
 * Returns null when the probe recommends nothing, which happens only when nothing fits; the surface then
 * shows `probe.blockers` instead of a menu.
 */
export function chooseInitial(probe: ArchiveProbe): { destination: DestinationId; tier: QualityTier } | null {
  if (probe.recommendation) {
    return { destination: probe.recommendation.destination, tier: probe.recommendation.tier };
  }
  return null;
}

/** Can the author press Publish on this pair? A refusal, never a redirect — the greyed row's own reason
 *  is already on screen saying why. */
export function isPublishable(probe: ArchiveProbe, destination: DestinationId, tier: QualityTier): boolean {
  return probe.destinations.some((d) => d.destination === destination && d.tier === tier && d.fits);
}

/**
 * Where a library can LIVE, as opposed to what you can carry away from it (Q-15).
 *
 * A `.archie.zip` is opened BY a viewer — it is an artifact, not a place that stays updated — so the
 * setup flow's "where should this live?" must not offer it, or a file ends up in the answer set for a
 * question about homes. It keeps its row in {@link rowsFor}: that function's contract is "every
 * destination, always", and the export menu still needs the zip's verdict and facts.
 *
 * Declared as a subset of {@link ROW_ORDER} rather than a second list, so the setup flow inherits the
 * best-first draw order instead of inventing one that can drift from it.
 */
export const SITE_DESTINATIONS: readonly DestinationId[] = ROW_ORDER.filter((id) => id !== "zip");

// ---------------------------------------------------------------------------------------------
// Object storage: the hand-off command
// ---------------------------------------------------------------------------------------------

/** On every screen that sends a copy to other people. What goes and what stays: location/what-stays.ts. */
export const FILES_LOSE = "Archie takes private data out of your files: where they were made, whose camera it was, comments and contact details. The name in “Creator” stays in them, with the copyright and the caption, and people can read it.";

/** Before a deposit and after it: many archives make a deposit public. */
export const DEPOSIT_HOLDS = "It holds earlier versions and deleted notes too, and an archive may make them public.";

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

/** Archie's own files, which the author had changed. The author can want their version back, so they must know. */
export const changedText = (paths: readonly string[], folder?: string): string =>
  `${folder ? `In the folder “${folder}” you` : "You"} had changed ${someOf(paths)}. Archie wrote ${paths.length === 1 ? "it" : "them"} again, because an old file can show what you deleted. To keep your version of a picture, add it to your library.`;
/** The site went into a new folder, and the one of an older Archie is still beside it. */
export const olderSiteText = (folder: string): string =>
  `The older website in “${folder}” is still there, and it may still have notes that you deleted. Do not put that folder online.`;

/** Why there is no single file, and what to do. `mb`: the size at the quality that the author chose. */
export const singleFileTooLargeText = (mb: number, tier: QualityTier, maxMb: number): string =>
  `At ${tier === "web" ? "Web" : "Full"} quality this library is about ${mb} MB. One file can hold about ${maxMb} MB, because a phone may not open a larger one. ${tier === "web" ? "Make" : "Choose Web quality and try again, or make"} the folder with the reader built in: it has no size limit, and it goes on any web host. To hand the library over without a web host, make a working copy.`;

/** Where Archie writes the tree before rclone sends it. A placeholder in the copy — the real path comes
 *  from the folder the author picks. */
export const RCLONE_LOCAL_PLACEHOLDER = "./my-library";
/** The remote:bucket the author types. `r2:` is the rclone remote name they configured; the default
 *  names Cloudflare R2 because that is the pricing the surface quotes (Archie-c85f pinned it). */
export const RCLONE_REMOTE_PLACEHOLDER = "r2:my-archive";

/**
 * The TWO-PASS upload command (Archie-c85f), and it is two passes for a measured reason.
 *
 * A plain `rclone sync` runs several transfers concurrently with no ordering guarantee, and in the
 * prototype run it uploaded `archie.json` FIRST. `archie.json` is the tree's commit marker
 * (`.claude/rules/render-core-data-integrity.md` contract 1: content first, marker LAST), so a reader
 * fetching mid-sync would see a valid-looking marker over a half-uploaded tree — it fails OPEN, which is
 * worse than the local torn-write case that discipline was written for. Excluding the marker from the
 * sync and copying it alone afterwards restores marker-last across a tool that has never heard of it.
 *
 * `local` is the folder Archie wrote; `remote` is the author's own `remote:bucket`.
 */
export function rcloneCommands(local: string, remote: string): [string, string] {
  const path = local.trim() || RCLONE_LOCAL_PLACEHOLDER;
  const r = remote.trim() || RCLONE_REMOTE_PLACEHOLDER;
  const quoted = (p: string) => (/^[\w./~:-]+$/.test(p) ? p : `"${p}"`); // the name of a folder can have spaces
  return [`rclone sync ${quoted(path)} ${r} --exclude archie.json`, `rclone copyto ${quoted(`${path}/archie.json`)} ${r}/archie.json`];
}

/** The bucket setting a reader's browser needs, stated as a fact beside the command rather than as
 *  something Archie configures — Archie never holds the author's credentials (Archie-c85f). */
export const BUCKET_CORS_NOTE =
  "One setting on the bucket: allow GET and HEAD from any origin. Without it a browser refuses to read the library's own files, and the site opens empty.";
