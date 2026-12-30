// Where a library last deployed — split out of `deploy-flows.svelte.ts` so the PUBLISH path can read
// it without pulling the deploy module in.
//
// WHY THE SPLIT. `deploy-flows.svelte.ts` is lazily imported on purpose (App.svelte's `ensurePub`),
// because it drags the GitHub REST + Tauri seams. Publishing now needs the remembered URL to bake
// real canvas ids (see `publishBaseFor`), and that read must not be the thing that makes the deploy
// bundle eager again. This module imports only two small ones.
//
// WHOSE SITE. Each record is of one library, by the name of its directory in the store (open-library.ts), and
// it stays in this browser or app. A library that is opened gets a new name, so it starts with no site: a
// copy from someone else must not aim at its author's site, and a copy of your own must not either.
import { openLibraryId } from "../open-library.js";
import { readJson, writeJson, safeGet, safeKeys, safeRemove, safeSet } from "../persisted.js";
import type { DeployTarget } from "./types.js";
import type { DestinationId } from "../archive-probe.js";

const HOMES = "archie:deploy:";
const TOKEN_REPOS = "archie:tokenRepo:";
const LAST_DESTINATIONS = "archie:publishedTo:";
const PAGES_STEPS = "archie:pagesStep:";
const NAME_ASKED = "archie:nameAsked:";
const VISITORS_FILES = "archie:visitorsFile:";
const SITE_ADDRESSES = "archie:siteAddress:";
const rememberKey = (libraryId: string) => HOMES + libraryId;
/** Until 2026-12 this one record was for every library. */
const OLD_KEY = rememberKey("archie-studio-library");

/** What the site of the open library is filed under. */
export const openLibrarySiteId = (): string => openLibraryId() ?? "first-library";

/** Give the one old record to the library that is stored now. The writing tab does this at its start, before
 *  a person can open another library, so no later one can take it. */
export function adoptOldHome(libraryId: string): void {
  const old = safeGet(OLD_KEY);
  if (old === null) return;
  safeRemove(OLD_KEY); // first: at worst the author names the site again
  if (safeGet(rememberKey(libraryId)) === null) safeSet(rememberKey(libraryId), old);
}

/** Forget the site of every library but `keep`. The others are gone from the store. */
export function forgetOtherSites(keep?: string): void {
  for (const kind of [HOMES, TOKEN_REPOS, LAST_DESTINATIONS, PAGES_STEPS, NAME_ASKED, VISITORS_FILES, SITE_ADDRESSES])
    for (const key of safeKeys(kind)) if (keep === undefined || key !== kind + keep) safeRemove(key);
}

/** The repository and branch that a library was last published to with a pasted token. They fill the form at
 *  the next visit. A publish replaces all that is on its branch, so the form must not go back to another one.
 *  It is not the library's home: `publishBaseFor` must not read it, or folder saves and zips would
 *  change their ids. The token is never here. */
export interface TokenRepo { owner: string; repo: string; branch?: string }
export function rememberTokenRepo(libraryId: string, { owner, repo, branch = "gh-pages" }: TokenRepo): void {
  writeJson(TOKEN_REPOS + libraryId, { owner, repo, branch } satisfies TokenRepo);
}
export const tokenRepo = (libraryId: string): TokenRepo | null =>
  readJson(TOKEN_REPOS + libraryId, (v): v is TokenRepo => typeof (v as TokenRepo | null)?.owner === "string" && typeof (v as TokenRepo).repo === "string");

/** Where the last publish went, so that the next one starts there. Only a preselection: like the token's
 *  repository, it is not the library's home, and `publishBaseFor` must not read it. */
export const rememberDestination = (libraryId: string, to: DestinationId): void => writeJson(LAST_DESTINATIONS + libraryId, to);
export const lastDestination = (libraryId: string): DestinationId | null =>
  readJson(LAST_DESTINATIONS + libraryId, (v): v is DestinationId => typeof v === "string") ?? (tokenRepo(libraryId) ? "github-pages" : null);

/** Publish asked for the library's name, and got an answer, which can be none. It does not ask again. */
export const rememberNameAsked = (libraryId: string): void => { safeSet(NAME_ASKED + libraryId, "1"); };
export const nameAsked = (libraryId: string): boolean => safeGet(NAME_ASKED + libraryId) !== null;

/** The exhibits in the last file for visitors, by id, for each exhibit that its window was opened from ("" is the library).
 *  The next file takes the place of that one on a website, so an exhibit that is not in it goes off that site. Null: the
 *  file had what the window begins with. */
export function rememberVisitorsFile(libraryId: string, from: string, ids: string[] | null): void {
  const { [from]: _, ...others } = visitorsFiles(libraryId);
  writeJson(VISITORS_FILES + libraryId, ids ? { ...others, [from]: ids } : others);
}
const visitorsFiles = (libraryId: string): Record<string, string[]> =>
  readJson(VISITORS_FILES + libraryId, (v): v is Record<string, string[]> => !!v && typeof v === "object" && Object.values(v).every(Array.isArray)) ?? {};
export const lastVisitorsFile = (libraryId: string, from: string): string[] | null => visitorsFiles(libraryId)[from] ?? null;

/** Where the person said that a website from Export will be, for the library ("") and for each exhibit that went alone, by id.
 *  "" is an answer too. It is not the library's home: a save must not change its ids for it. */
export function rememberSiteAddress(libraryId: string, from: string, address: string): void {
  writeJson(SITE_ADDRESSES + libraryId, { ...siteAddresses(libraryId), [from]: address });
}
const siteAddresses = (libraryId: string): Record<string, string> =>
  readJson(SITE_ADDRESSES + libraryId, (v): v is Record<string, string> => !!v && typeof v === "object" && Object.values(v).every((a) => typeof a === "string")) ?? {};
/** Before the first answer, the site that the library has already. */
export const siteAddress = (libraryId: string, from: string): string => siteAddresses(libraryId)[from] ?? (from === "" ? publishBaseFor(libraryId) : "");

/** The address of a site whose files are on GitHub, while GitHub does not show them yet: the person still has to turn
 *  Pages on. Null once the address has answered. */
export function rememberPagesStep(libraryId: string, url: string | null): void {
  if (url === null) safeRemove(PAGES_STEPS + libraryId);
  else writeJson(PAGES_STEPS + libraryId, url);
}
export const pagesStep = (libraryId: string): string | null =>
  readJson(PAGES_STEPS + libraryId, (v): v is string => typeof v === "string");

/** Where a library lives — its HOME (Q-15), not merely where it last deployed.
 *
 *  `publishedAt` is OPTIONAL and must stay so: every record written before Q-15 lacks it, and a
 *  reader that assumes it strands every author who deployed before this shipped. Absent means
 *  "we don't know when", which the publish sheet renders as nothing — never as "never". */
export interface RememberedHome {
  target: DeployTarget;
  url: string;
  publishedAt?: number;
}

/** Remember where this library last deployed, for the update-confirm return visit, the publish base,
 *  AND the publish sheet's "last published" line. Stores `{ target, url, publishedAt }` ONLY — never
 *  the token/session. A persist failure is not worth failing a landed deploy over (writeJson swallows
 *  it); the remembered target is a convenience. */
export function rememberTarget(libraryId: string, target: DeployTarget, url: string): void {
  writeJson(rememberKey(libraryId), { target, url, publishedAt: Date.now() } satisfies RememberedHome);
}

/** The remembered target for a library, or null if it has never deployed (or the store is unreadable).
 *  No shape validation (trust-the-parse, matching the original behavior) — only absence/corruption
 *  collapse to null. */
export function rememberedTarget(libraryId: string): RememberedHome | null {
  return readJson<RememberedHome>(rememberKey(libraryId));
}

/** Disown the home, once a publish to another place has finished (Q-15). A look at the other places keeps it.
 *
 *  This also resets `publishBaseFor` to `""`, which is the point rather than a side effect: ids must
 *  not keep being baked against a URL the author has just disowned. A library with no home is a
 *  no-op, so the caller never has to check first. */
export function forgetTarget(libraryId: string): void {
  safeRemove(rememberKey(libraryId));
}

/**
 * The base URL a publish should bake into manifest / canvas / annotation ids.
 *
 * THE RULE (decided 2026-07-26). A published id should say where the thing actually lives, or say
 * nothing — never a placeholder. `WORKING_IRI_BASE` (`https://archie.demo/`) is the Studio's internal
 * identifier namespace and its own doc says it is "never published"; it was in fact being baked into
 * every published tree, so every deployed site carried manifest and canvas ids on a domain nobody
 * owns, and ADR-0021's cite ladder resolved to nothing.
 *
 * So:
 *   - deployed before → that library's live URL (absolute ids, IIIF-correct, cites resolve)
 *   - never deployed  → `""`, i.e. RELATIVE ids (`voynich/canvas/o1`)
 *
 * Relative is the honest answer for a zip nobody has a destination for yet: the tree is
 * self-contained and correct wherever it lands, and if the author later deploys it, publish re-mints
 * every id against the real origin (`rebaseCanvasId`) — including the annotation targets, which is
 * what makes changing the base non-destructive at all.
 *
 * A first-time DEPLOY does not come through here: it knows its URL from `pagesUrlFor(owner, repo)`
 * before it stages, and passes it explicitly.
 */
export function publishBaseFor(libraryId: string): string {
  const url = rememberedTarget(libraryId)?.url;
  if (!url) return "";
  return url.endsWith("/") ? url : `${url}/`; // publishLibrary joins `${base}${slug}/…`
}
