// GH-Pages publish adapter (CONTEXT: "Publish = zip-primitive + per-host adapters"; the GH
// adapter uses the GitHub git-trees API — "replace this tree" matches our regenerated site).
// The published-tree snapshot (FileContent / collectFiles) lives in ./snapshot.ts.
// What remains below is the createBlob/tree/commit/ref fetch sequence: a thin browser/network
// layer (sketched in publishToGitHub, browser-verified — not headless).

import { planPush, localBlobShas, EMPTY_REMOTE_TREE, type RemoteTreeIndex } from "./push-delta.js";
import { isMediaName, toBase64, type FileContent } from "./snapshot.js";
import type { ArchieMarker } from "./marker.js";
import { OwnFiles, SITE_ENTRIES } from "./own-files.js";
import { mapLimit } from "../concurrency.js";

/** A git-trees entry: inline `content` for text, or `bytes` for binary (uploaded as a blob first). */
export type GitTreeEntry =
  | { path: string; mode: "100644"; type: "blob"; content: string }
  | { path: string; mode: "100644"; type: "blob"; bytes: Uint8Array<ArrayBuffer> };

/** Build the GitHub git-trees payload (one entry per file), sorted by path for determinism. */
export function buildGitTree(files: Record<string, FileContent>): GitTreeEntry[] {
  return Object.entries(files)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([path, fc]) =>
      "text" in fc
        ? { path, mode: "100644", type: "blob", content: fc.text }
        : { path, mode: "100644", type: "blob", bytes: fc.bytes },
    );
}

export interface GitHubTarget {
  owner: string;
  repo: string;
  branch?: string;
  /** A GitHub token with Contents: write (push the tree/create the repo) + Pages: write (auto-enable
   *  Pages). Type-agnostic — a fine-grained PAT, a classic PAT, or a `gho_` device-flow token all work.
   *  NOT persisted by this engine (paste-each-publish, CONTEXT: token not stored). */
  token: string;
}

/** Coarse publish progress for the UI — media upload is the long part (one request per asset), so it
 *  carries a count; the rest is a single labelled step.
 *
 *  `comparing` is the incremental push's read of what GitHub already holds (Archie-53e3), and
 *  `uploading.unchanged` is how many files that read spared. The pair is what lets the UI say
 *  "uploading 300 changed files" rather than "uploading 4,132" — the ticket's stated requirement for
 *  a progress model that can tell an incremental republish from a full one. */
export type PublishProgress =
  | { phase: "comparing" }
  | { phase: "uploading"; done: number; total: number; unchanged: number }
  | { phase: "committing" }
  | { phase: "enabling-pages" };

/** The outcome of a publish, used to render an honest success screen (commit landed; Pages may not be live). */
export interface GitHubPublishResult extends StillOnGitHub {
  commitUrl: string;
  /** Visitor-facing site address (project- vs user-site aware). */
  pagesUrl: string;
  /** True only if Pages is now serving the published branch. False ⇒ the author must enable Pages manually. */
  pagesEnabled: boolean;
}

/** A publish failure carrying a cause the author can act on (mapped from the GitHub status). */
export class GitHubPublishError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = "GitHubPublishError";
  }
}

/** Another publish, or a hand edit, moved the branch after this publish read it. Nothing was replaced. */
export class SiteChangedError extends GitHubPublishError {
  constructor(status?: number) {
    super("The site changed while you were publishing. Publishing again will replace that version.", status);
    this.name = "SiteChangedError";
  }
}

/** GitHub refuses any file over 100 MiB (docs.github.com, "About large files on GitHub"). */
export const GITHUB_MAX_FILE_BYTES = 100 * 1024 * 1024;

/** Refuse before the upload starts: GitHub rejects the whole push over one such file, after the author
 *  has waited for every byte. */
export function assertGitHubAcceptsSize(path: string, bytes: number, maxBytes: number = GITHUB_MAX_FILE_BYTES): void {
  if (bytes <= maxBytes) return;
  const mb = (n: number) => Math.round(n / (1024 * 1024));
  throw new GitHubPublishError(
    `“${path.split("/").pop()}” is ${mb(bytes)} MB. GitHub doesn't accept files over ${mb(maxBytes)} MB. Use a smaller version, or publish to a folder instead.`,
  );
}

/** {@link assertGitHubAcceptsSize} for every file of a site already read into memory. */
export function assertGitHubAcceptsFiles(files: Record<string, FileContent>, maxBytes: number = GITHUB_MAX_FILE_BYTES): void {
  for (const [path, content] of Object.entries(files)) {
    // Text is pages and JSON; its UTF-16 length is a lower bound on its bytes, which is close enough here.
    assertGitHubAcceptsSize(path, "text" in content ? content.text.length : content.bytes.length, maxBytes);
  }
}

/** GitHub answers 403 or 429 at its limits, and 403 also for a token that may not do this
 *  (docs.github.com, "Rate limits for the REST API"). */
const isLimit = (res: Response, message = ""): boolean =>
  res.status === 429 || (res.status === 403 && (/rate limit/i.test(message) || res.headers.has("retry-after") || res.headers.get("x-ratelimit-remaining") === "0"));

/** The steps of {@link publishToGitHub} that send the files. The branch still has the old site then, and only the
 *  browser form gets there: the desktop app has nothing to say "use the desktop app" to. */
const UPLOADS: ReadonlySet<string> = new Set(["image upload", "file tree", "commit"]);
const LIMIT_IN_UPLOAD = "Nothing was published. GitHub takes only a limited number of files in a short time, and this library has more. Wait an hour and try once more. If it stops again, use Archie for desktop: it sends all files at once.";

/** Map a failed GitHub response to an actionable cause — token / scope / repo, never "undefined.sha". */
async function ghError(res: Response, what: string): Promise<GitHubPublishError> {
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  // Keep the raw status + GitHub detail in the console for debugging; never surface them to the author.
  console.error(`[publish] GitHub ${res.status} during '${what}'${body?.message ? `: ${body.message}` : ""}`);
  // Plain-language name for the step that failed (no git-plumbing tokens reach the author).
  const step =
    what === "image upload" ? "uploading an image"
    : what === "file tree" ? "preparing your files"
    : what === "branch lookup" || what === "branch update" ? "updating the published branch"
    : what === "commit" ? "saving the publish"
    : "publishing";
  const msg =
    isLimit(res, body?.message) ? (UPLOADS.has(what) ? LIMIT_IN_UPLOAD : "Couldn't publish: GitHub takes only a limited number of requests in a short time. Wait an hour and try once more.")
    : res.status === 401 ? "Couldn't publish: your token was rejected. It may be invalid or expired — paste a fresh one and try again."
    : res.status === 403 ? "Couldn't publish: the token doesn't have access. Check that it has Contents and Pages write access, then try again."
    : res.status === 404 ? "Couldn't publish: we couldn't find that repository. Check the repository name and that the token can access it."
    : `Couldn't publish while ${step}. Check the repository name and that the token has Contents and Pages write access, then try again.`;
  return new GitHubPublishError(msg, res.status);
}

const ghHeaders = (token: string) => ({ Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "Content-Type": "application/json" });

const NOT_SENT = "Nothing was published. The connection to GitHub was lost. Check your internet connection, then publish again.";
const LOST_AT_THE_END = "The connection to GitHub was lost at the last step, so Archie can't tell if your site is updated. Publish again: that is safe.";

/** Say in words that no answer came. A browser reports that as a TypeError ("Failed to fetch"). `ask` is one request and
 *  the read of its answer, no more: a TypeError of our own code must not look like a lost connection. */
async function answered<T>(ask: () => Promise<T>, words = NOT_SENT): Promise<T> {
  try {
    return await ask();
  } catch (err) {
    if (!(err instanceof TypeError)) throw err;
    console.error("[publish] no answer from GitHub", err);
    throw new GitHubPublishError(words);
  }
}

/** For a file: ask once more after a second when no answer came. The same bytes always get the same id, so a file that
 *  did arrive is not there twice. An answer, such as "too many", is never asked again. As `fetchBytes` in fs/http.ts. */
const twice = <T>(ask: () => Promise<T>): Promise<T> =>
  ask().catch(async (err: unknown) => {
    if (!(err instanceof TypeError)) throw err;
    await new Promise((resolve) => setTimeout(resolve, 1000));
    return ask();
  });

/** fetch + ok-check + JSON parse; throws a mapped GitHubPublishError on any non-2xx (no silent undefined sha), and
 *  when no answer comes. */
async function ghJson<T>(url: string, init: RequestInit, what: string, tries = <A>(ask: () => Promise<A>) => ask()): Promise<T> {
  const { res, json } = await answered(() => tries(async () => {
    const res = await fetch(url, init);
    return { res, json: res.ok ? (await res.json()) as T : undefined };
  }));
  if (!res.ok) throw await ghError(res, what);
  return json as T;
}

/** Visitor-facing Pages URL: a `{owner}.github.io` repo is a user/org site (root); any other repo is a
 *  project site at `/{repo}/`. */
export function pagesUrlFor(owner: string, repo: string): string {
  const o = owner.trim(), r = repo.trim();
  return r.toLowerCase() === `${o.toLowerCase()}.github.io` ? `https://${o}.github.io/` : `https://${o}.github.io/${r}/`;
}

/**
 * Ensure the target repo exists under the authenticated user, creating it if not. POSTs `/user/repos`
 * with `{ name, private: false }` and NO `auto_init` — desktop git push creates the first branch,
 * and an auto-init README would add unrelated content on `main` while we publish to `gh-pages`
 * (docs/plans/GHPAGES-PUBLISH-UX.md correction). Creation ONLY: a 422 ("name already exists") means the
 * repo is already there and is returned as `'exists'` — this never repoints or mutates an existing repo.
 * Any other non-201 status throws a mapped `GitHubPublishError` via `ghError`.
 */
export async function ensureRepo(owner: string, repo: string, token: string): Promise<"created" | "exists"> {
  const headers = ghHeaders(token);
  const res = await fetch("https://api.github.com/user/repos", { method: "POST", headers, body: JSON.stringify({ name: repo, private: false }) });
  if (res.status === 201) return "created";
  if (res.status === 422) return "exists"; // name already exists on this account → the repo is there; leave it untouched.
  throw await ghError(res, "repo creation");
}

/** In-flight blob uploads — bounded because an unbounded Promise.all over every asset trips GitHub's
 *  secondary rate limit on media-heavy libraries. */
const BLOB_CONCURRENCY = 6;

/** At the top of the branch, GitHub keeps the author's own web address in this file. Archie never writes it. */
const DOMAIN_FILE = "CNAME";

/**
 * Read the target branch's tree as `path -> blob sha`, so the push can reference blobs GitHub already
 * has instead of re-uploading them (Archie-53e3; the reasoning lives in `push-delta.ts`), and so that
 * {@link DOMAIN_FILE} is carried over.
 *
 * A listing that failed, or that GitHub cut (100,000 entries / 7 MB), only costs a full upload. The top folder is
 * then read alone, because it is short and it tells whether there is a web address. Without that answer the publish
 * stops: the push replaces the whole branch, so the site could lose its address and nobody would know why.
 */
async function readRemoteTree(api: string, headers: Record<string, string>, commitSha: string): Promise<RemoteTreeIndex> {
  type Listing = { tree?: { path?: string; type?: string; sha?: string }[]; truncated?: boolean };
  const blobsOf = (listing: Listing | null): Record<string, string> | null => {
    if (!listing || listing.truncated || !Array.isArray(listing.tree)) return null;
    const blobs: Record<string, string> = {};
    for (const e of listing.tree) if (e.type === "blob" && e.path && e.sha) blobs[e.path] = e.sha;
    return blobs;
  };
  try {
    const commit = await ghJson<{ tree: { sha: string } }>(`${api}/git/commits/${commitSha}`, { headers }, "remote tree");
    const tree = `${api}/git/trees/${commit.tree.sha}`;
    const all = blobsOf(await ghJson<Listing>(`${tree}?recursive=1`, { headers }, "remote tree").catch((err: unknown) => {
      console.warn("[publish] couldn't list the published branch — re-uploading every file", err);
      return null;
    }));
    if (all) return { blobs: all, truncated: false };
    const top = blobsOf(await ghJson<Listing>(tree, { headers }, "remote tree"));
    if (!top) throw new Error("GitHub did not list the top folder of the branch");
    return { blobs: top, truncated: true };
  } catch (err) {
    console.error("[publish] couldn't read the published branch", err);
    throw new GitHubPublishError(
      "Nothing was published. Archie couldn't read the site that is online now, so it can't tell whether the site has a web address of its own to keep. Try again in a moment.",
      err instanceof GitHubPublishError ? err.status : undefined,
    );
  }
}

/** `<exhibit>/annotations/history/<note>.json`, and the same for sections. The indexes hold no text. */
const HISTORY_PAGE = /^[^/]+\/(?:annotations|structure)\/history\/(?!index\.json$)/;
export const isHistoryPage = (path: string): boolean => HISTORY_PAGE.test(path);

/** What an update took off the site and GitHub still has in the repository's history. */
export interface StillOnGitHub {
  /** Earlier versions or deleted notes, which a person may believe are gone everywhere. */
  historyGone?: true;
  /** Only the last wording of a note, or a file such as a photo. */
  olderFiles?: true;
}

/**
 * Compare the last site with the new one. The listing tells it when a history page is not in the new tree. A page that
 * only changed can have lost its earlier versions, or can be a new wording of a note. Then the site's own
 * `archie.json`, some 150 bytes, says if it had earlier versions at all. `shas`: at least the history pages of the new
 * tree. `has`: is this path in it? When that file cannot be read, the answer is `historyGone`.
 */
async function stillOnGitHub(api: string, headers: Record<string, string>, remote: RemoteTreeIndex, shas: Record<string, string>, has: (path: string) => boolean): Promise<StillOnGitHub> {
  const paths = Object.keys(remote.blobs), pages = paths.filter(isHistoryPage);
  if (pages.some((path) => !has(path))) return { historyGone: true };
  const changed = pages.some((path) => remote.blobs[path] !== shas[path]);
  const lesser: StillOnGitHub = changed || paths.some((path) => /^[^/]+\/assets\/[^/]+$/.test(path) && !has(path)) ? { olderFiles: true } : {};
  const marker = remote.blobs["archie.json"];
  if (remote.truncated ? marker === undefined : !changed) return lesser;
  if (marker === undefined) return { historyGone: true };
  try {
    const { content } = await ghJson<{ content: string }>(`${api}/git/blobs/${marker}`, { headers }, "archie.json");
    return (JSON.parse(atob(content.replace(/\s/g, ""))) as Partial<ArchieMarker>).history !== "present" ? { historyGone: true } : lesser;
  } catch (err) {
    console.warn("[publish] couldn't read what the last publish held", err);
    return { historyGone: true };
  }
}

/** {@link stillOnGitHub} for a push that does not go through {@link publishToGitHub}. Ask before the push.
 *  `history`: the history pages of the new tree. `paths`: all of its files. It never throws: when the listing fails,
 *  nobody knows, so it says nothing. */
export async function updateLeavesOnGitHub(target: GitHubTarget, history: Record<string, FileContent>, paths: Iterable<string>): Promise<StillOnGitHub> {
  const api = `https://api.github.com/repos/${target.owner}/${target.repo}`;
  const headers = ghHeaders(target.token), all = new Set(paths);
  try {
    const res = await fetch(`${api}/git/trees/${encodeURIComponent(target.branch ?? "gh-pages")}?recursive=1`, { headers, cache: "no-store" });
    if (res.status === 404 || res.status === 409) return {}; // nothing is there yet
    if (!res.ok) throw await ghError(res, "remote tree");
    const { tree, truncated } = await res.json() as { tree: { path: string; type: string; sha: string }[]; truncated?: boolean };
    const blobs = Object.fromEntries(tree.filter((e) => e.type === "blob").map((e) => [e.path, e.sha]));
    return await stillOnGitHub(api, headers, { blobs, truncated: truncated === true }, await localBlobShas(history), (path) => all.has(path));
  } catch (err) {
    console.warn("[publish] couldn't look at what the site held before", err);
    return {};
  }
}

/** Something on the published branch that the next publish takes away. `name`: its path. `original`: the original
 *  photos of an exhibit, which an earlier Archie put there. They are the one kind of Archie's own old files that is
 *  named: they are somebody's own photos. */
export interface RemovedEntry { name: string; folder: boolean; original?: true }
/** `canBeMore`: `entries` can lack a file of a person's. GitHub did not list every file, or an older Archie made the site
 *  and nothing proves whose each file is.
 *  `media`: how many pictures, thumbnails, tiles and recordings of these exhibits are on the branch, so that the author
 *  can hear how much is left to send. Absent when GitHub did not list every file. */
export interface RemovedFromSite { entries: RemovedEntry[]; canBeMore: boolean; media?: number }

const ORIGINALS = /^([^/]+\/assets-original)\/[^/]+$/;

/**
 * What a publish of these exhibits takes away from the branch. At the top: all that is there now, but for the names that
 * the new site also has and {@link DOMAIN_FILE}. A deleted exhibit is one of these. In the folders that stay: what
 * Archie did not make (ADR-0029), a folder of a person's as one thing. Other old files of Archie's are not named.
 * The original photos of an exhibit are, as one thing and first: a publish sends them no more.
 *
 * One request for the names, and two small ones for `archie.json` and the list of Archie's files, when there is a list.
 * One more when GitHub cut the names (over 100,000 files or 7 MB): the top must be whole. A branch or a repository that
 * GitHub does not find (404), or a repository with nothing in it (409), has nothing to take away. It throws when nobody
 * looked, and when nothing is found but there can be more, so that the caller does not say "nothing goes".
 */
export async function whatPublishRemoves(target: GitHubTarget, exhibitSlugs: readonly string[]): Promise<RemovedFromSite> {
  const git = `https://api.github.com/repos/${target.owner}/${target.repo}/git`, headers = ghHeaders(target.token);
  const list = async (query: string) => {
    const res = await fetch(`${git}/trees/${encodeURIComponent(target.branch ?? "gh-pages")}${query}`, { headers, cache: "no-store" });
    if (res.status === 404 || res.status === 409) return { tree: [] };
    if (!res.ok) throw await ghError(res, "remote tree");
    return await res.json() as { tree?: { path: string; type: string; sha: string; size?: number }[]; truncated?: boolean };
  };
  const all = await list("?recursive=1"), top = all.truncated ? await list("") : all;
  if (!Array.isArray(all.tree) || !Array.isArray(top.tree) || top.truncated) throw new GitHubPublishError("GitHub did not list the top folder of the branch");
  const stays = new Set([...SITE_ENTRIES, ...exhibitSlugs, DOMAIN_FILE]);
  const going: RemovedEntry[] = top.tree.flatMap(({ path, type }) => (path.includes("/") || stays.has(path) ? [] : [{ name: path, folder: type === "tree" }]));

  const files = new Map(all.tree.flatMap((e) => (e.type === "blob" ? [[e.path, e]] : [])));
  const staying = [...files.keys()].filter((path) => path.includes("/") && stays.has(path.slice(0, path.indexOf("/"))));
  const { theirs, certain } = await OwnFiles.notMadeByArchie(new Map([...files].map(([path, { size }]) => [path, size ?? 0])), async (path) => {
    const res = await fetch(`${git}/blobs/${files.get(path)!.sha}`, { headers: { ...headers, Accept: "application/vnd.github.raw+json" } });
    if (!res.ok) throw await ghError(res, path);
    return res.text();
  });
  const isTheirs = new Set(theirs), shared = new Set(staying.filter((path) => !isTheirs.has(path)).flatMap(foldersOf));
  const names = new Map<string, RemovedEntry>();
  for (const path of staying) {
    if (!isTheirs.has(path)) continue;
    const folder = foldersOf(path).slice(1).find((dir) => !shared.has(dir)); // not the exhibit's own: the new site has it
    names.set(folder ?? path, { name: folder ?? path, folder: folder !== undefined });
  }
  const originals = new Set(staying.flatMap((path) => (isTheirs.has(path) ? [] : ORIGINALS.exec(path)?.[1] ?? [])));
  const entries = [...[...originals].map((name): RemovedEntry => ({ name, folder: true, original: true })), ...going, ...names.values()];
  const canBeMore = all.truncated === true || (staying.length > 0 && !certain);
  if (entries.length === 0 && canBeMore) {
    throw new GitHubPublishError("Archie can't tell whether a person's files are in the folders of this site: an older Archie made it, or it is too large to list");
  }
  const slugs = new Set(exhibitSlugs);
  const media = staying.filter((path) => slugs.has(path.slice(0, path.indexOf("/"))) && isMediaName(path) && !ORIGINALS.test(path)).length;
  return { entries, canBeMore, ...(all.truncated ? {} : { media }) };
}
/** `a/b/c.txt` → `a`, `a/b`. */
const foldersOf = (path: string): string[] => path.split("/").slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join("/"));

/** Read the branch's current commit. GitHub lets a browser reuse this answer for a minute, and a stale
 *  tip would make the next publish build on the wrong parent, so the read always goes to GitHub. */
const readBranch = (api: string, headers: Record<string, string>, branch: string): Promise<Response> =>
  fetch(`${api}/git/ref/heads/${branch}`, { headers, cache: "no-store" });

const tipOf = async (res: Response): Promise<string> => (await res.json() as { object: { sha: string } }).object.sha;

/**
 * Give an empty repository its first commit. GitHub answers 409 to every git request until it has one, and names
 * this endpoint as the way to start (docs.github.com, "Using the REST API to interact with your Git database").
 * GitHub also answers 409 while a repository is not available, so this writes only after the list of branches came
 * back empty. The request has no `sha`, so GitHub refuses to replace a file. The file goes to the default branch.
 */
async function startEmptyRepo(api: string, headers: Record<string, string>): Promise<void> {
  const notReady = () => new GitHubPublishError("Couldn't publish: the repository isn't ready. If it is new and empty, open it on GitHub, add a README file, then publish again.", 409);
  const branches = await answered(() => fetch(`${api}/branches?per_page=1`, { headers, cache: "no-store" }));
  const list: unknown = branches.ok ? await branches.json().catch(() => null) : null;
  if (!Array.isArray(list) || list.length > 0) throw notReady();
  const res = await answered(() => fetch(`${api}/contents/README.md`, {
    method: "PUT", headers,
    body: JSON.stringify({ message: "Start the repository", content: btoa("Published with Archie. The website has a branch of its own.\n") }),
  }));
  if (res.status === 409 || res.status === 422) throw notReady();
  if (!res.ok) throw await ghError(res, "first file");
}

/** Point the branch at `commitSha`, only if it still holds `baseSha` (undefined: the branch is new).
 *  GitHub answers 409 or 422 for a moved branch and for other refusals alike, so read the branch again
 *  to tell them apart. */
async function moveBranch(api: string, headers: Record<string, string>, branch: string, baseSha: string | undefined, commitSha: string): Promise<void> {
  // GitHub can have moved the branch when its answer is lost, so these words do not say that nothing was published.
  const res = await answered(() => (baseSha
    ? fetch(`${api}/git/refs/heads/${branch}`, { method: "PATCH", headers, body: JSON.stringify({ sha: commitSha, force: false }) })
    : fetch(`${api}/git/refs`, { method: "POST", headers, body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: commitSha }) })), LOST_AT_THE_END);
  if (res.ok) return;
  if (res.status === 409 || res.status === 422) {
    const now = await readBranch(api, headers, branch).then((r) => (r.ok ? tipOf(r) : baseSha)).catch(() => baseSha);
    if (now !== baseSha) throw new SiteChangedError(res.status);
  }
  throw await ghError(res, "branch update");
}

/**
 * LEGACY browser-PAT path — do NOT extend. The one-motion desktop deploy uploads via a single git pack
 * push in Rust (`gh_push_tree`), not this per-blob JS engine; see docs/decisions/archie.md Q-13. It
 * survives only for the browser paste-a-PAT flow (apps/studio/src/publish-flows.svelte.ts `publish`);
 * its `ghJson`/`ghError` REST helpers, `pagesUrlFor`, `enablePages`, and `ensureRepo` are reused by the
 * desktop path, but the upload sequence below is not.
 *
 * Push a published file tree to a GitHub Pages branch via the git-trees API: read what the branch
 * already holds, upload only the files GitHub cannot already name (bounded concurrency → sha),
 * create tree → commit → update ref, then best-effort enable Pages. Every network step ok-checks and
 * throws a mapped cause on failure. `onProgress` (optional) reports the compare + media-upload phases
 * plus the commit/Pages steps for the UI.
 *
 * INCREMENTAL (Archie-53e3). The tree is still emitted COMPLETE — no `base_tree` — but an unchanged
 * file contributes a `sha` reference to a blob GitHub already stores rather than its bytes, so a
 * republish costs one blob POST per CHANGED asset instead of one per asset. Deletions stay structural:
 * a path absent from `files` is absent from the tree, but for the author's own `CNAME`. See `push-delta.ts` for why the failure
 * directions are all "re-upload" and never "skip".
 *
 * @deprecated Legacy browser-PAT path; do not extend. Desktop uses git push instead.
 *
 * BROWSER/NETWORK — verified in the browser, not headless. The pure tree-building and the pure delta
 * are unit-tested; the sequence + error mapping are covered with a mocked fetch.
 */
export async function publishToGitHub(
  files: Record<string, FileContent>,
  target: GitHubTarget,
  onProgress?: (p: PublishProgress) => void,
): Promise<GitHubPublishResult> {
  assertGitHubAcceptsFiles(files);
  const branch = target.branch ?? "gh-pages";
  const api = `https://api.github.com/repos/${target.owner}/${target.repo}`;
  const headers = ghHeaders(target.token);

  // 1. base ref -> base commit. A missing branch (404) is fine (fresh branch); other failures are real.
  //    This runs BEFORE the upload now: the base commit's tree is what makes the push incremental.
  let refRes = await answered(() => readBranch(api, headers, branch));
  if (refRes.status === 409) {
    await startEmptyRepo(api, headers);
    refRes = await answered(() => readBranch(api, headers, branch));
  }
  if (!refRes.ok && refRes.status !== 404) throw await ghError(refRes, "branch lookup");
  const baseCommitSha = refRes.ok ? await answered(() => tipOf(refRes)) : undefined;

  // 2. what does GitHub already have? A fresh branch holds nothing, which is a TRUSTWORTHY empty index.
  onProgress?.({ phase: "comparing" });
  const localShas = await localBlobShas(files);
  const remote = baseCommitSha ? await readRemoteTree(api, headers, baseCommitSha) : EMPTY_REMOTE_TREE;
  const plan = planPush(localShas, remote);
  const left = await stillOnGitHub(api, headers, remote, localShas, (path) => path in files);
  const reference = new Set(plan.toReference);

  // 3. binary entries GitHub lacks upload as blobs (git-trees `content` is UTF-8 only); changed text
  //    stays inline; anything unchanged names its existing sha and costs no request at all.
  const entries = buildGitTree(files);
  const total = entries.filter((e) => "bytes" in e && !reference.has(e.path)).length;
  const unchanged = plan.toReference.length;
  let done = 0;
  if (total > 0) onProgress?.({ phase: "uploading", done, total, unchanged });
  const tree = await mapLimit(entries, BLOB_CONCURRENCY, async (e) => {
    const known = localShas[e.path];
    if (known && reference.has(e.path)) return { path: e.path, mode: e.mode, type: e.type, sha: known };
    if ("content" in e) return { path: e.path, mode: e.mode, type: e.type, content: e.content };
    // The only place that makes base64: for a file that GitHub lacks, when its turn comes.
    const { sha } = await ghJson<{ sha: string }>(`${api}/git/blobs`, { method: "POST", headers, body: JSON.stringify({ content: toBase64(e.bytes), encoding: "base64" }) }, "image upload", twice);
    onProgress?.({ phase: "uploading", done: ++done, total, unchanged });
    return { path: e.path, mode: e.mode, type: e.type, sha };
  });
  onProgress?.({ phase: "committing" });
  const domain = remote.blobs[DOMAIN_FILE];
  if (domain && !(DOMAIN_FILE in files)) tree.push({ path: DOMAIN_FILE, mode: "100644", type: "blob", sha: domain });

  // 4. create the tree (still replace-this-tree: no base_tree, so a removed path drops out by omission).
  const { sha: treeSha } = await ghJson<{ sha: string }>(`${api}/git/trees`, { method: "POST", headers, body: JSON.stringify({ tree }) }, "file tree");
  // 5. create the commit.
  const commit = await ghJson<{ sha: string; html_url: string }>(`${api}/git/commits`, {
    method: "POST", headers,
    body: JSON.stringify({ message: "Publish via Archie", tree: treeSha, ...(baseCommitSha ? { parents: [baseCommitSha] } : {}) }),
  }, "commit");
  // 6. point the branch at the new commit (create the ref if the branch is new), unless it moved.
  await moveBranch(api, headers, branch, baseCommitSha, commit.sha);
  // 7. best-effort: enable Pages (deploy-from-branch). The commit ALREADY landed, so a Pages failure
  //    (missing Pages scope, org policy, private-repo entitlement) must NOT fail the publish — report it.
  onProgress?.({ phase: "enabling-pages" });
  const pagesEnabled = await enablePages(api, headers, branch);
  return { commitUrl: commit.html_url, pagesUrl: pagesUrlFor(target.owner, target.repo), pagesEnabled, ...left };
}

/**
 * Enable GitHub Pages for `owner/repo`'s `branch`, addressed by the same owner/repo/token triple as
 * {@link ensureRepo} — the desktop deploy path (Q-13) calls this AFTER `gh_push_tree` has landed the
 * commit, so it must never throw for a Pages-only failure: a false return means "the commit is live but
 * the author has to flip Pages on themselves" (drives the `manual-pages` state). Delegates to the same
 * private {@link enablePages} the legacy browser path uses, so the "never repoint an existing Pages
 * config" invariant has ONE definition. Returns true iff Pages now serves `branch`.
 */
export async function enablePagesFor(owner: string, repo: string, token: string, branch = "gh-pages"): Promise<boolean> {
  const api = `https://api.github.com/repos/${owner}/${repo}`;
  const headers = ghHeaders(token);
  return enablePages(api, headers, branch);
}

/** Turn on GitHub Pages for the published branch, but NEVER touch an existing Pages config: if the repo
 *  already serves Pages from a *different* branch (e.g. a docs site on `main`), we leave it alone and
 *  return false (the author decides) rather than silently repointing it. Returns true only if Pages is
 *  now — or already was — serving the branch we published; false otherwise (incl. no Pages scope/policy). */
async function enablePages(api: string, headers: Record<string, string>, branch: string): Promise<boolean> {
  try {
    // Only a confirmed missing configuration permits creation. Failed reads are not absence.
    const get = await fetch(`${api}/pages`, { headers });
    if (get.ok) {
      const cur = (await get.json()) as { source?: { branch?: string } } | null;
      return cur?.source?.branch === branch;
    }
    if (get.status !== 404) return false;
    const post = await fetch(`${api}/pages`, { method: "POST", headers, body: JSON.stringify({ source: { branch, path: "/" } }) });
    return post.ok || post.status === 409;
  } catch {
    // The commit has already landed. A transport or response failure belongs to the manual-Pages
    // result, so deploy can retain its destination and report the successful push honestly.
    return false;
  }
}
