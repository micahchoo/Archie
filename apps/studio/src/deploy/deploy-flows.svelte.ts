// The one-motion "Publish to the web" deploy — the function the Publish button ultimately calls
// (plan Task 8). It stitches four platform seams into a single flow:
//   staging → creating-repo → pushing → enabling-pages → live URL
// Separate from publish-flows.svelte.ts so the GitHub REST + Tauri seams load only when needed.
//
// SEAM (how the library reaches deploy, for Task 10): `createDeployFlows({ library, projectSite })`.
// `library` is the stable `{ id }` that keys the remembered-target store. `projectSite`
// is the SAME projection publish-flows' private `projectSite()` builds — the App injects it here so
// media tiling / thumbnails match every other sink and this module never has to duplicate the
// browser-only tiling closures. deployToPages then keeps the exact Task-8 contract signature `(session, target, onProgress)`.
//
// TOKEN SAFETY (Q-12): the token lives only in `session` (in memory) and is handed to `gh_push_tree`
// as a push credential. It is NEVER written to the remembered-target store — that store holds
// `{ target, url }` only, both safe to persist and log.
//
// DESKTOP-ONLY (Q-13): the pack push is Rust (`gh_push_tree`) behind Tauri; calling this on the web
// throws a typed `push` error early. The Tauri path/fs/core modules are lazy dynamic imports (like
// tauri-fs.ts) so they never load in the browser bundle.

import { assertGitHubAcceptsSize, assertSafeSegment, ensureRepo, enablePagesFor, isHistoryPage, mapLimit, pagesUrlFor, updateLeavesOnGitHub, GitHubPublishError, PUBLISH_CONCURRENCY, type FsDirectory, type FsFile, type Filesystem, type StillOnGitHub } from "@render/core";
import { isTauri } from "../tauri-fs.js";
import { rememberTarget } from "./remembered.js";
import type { DeploySession, DeployTarget, DeployProgress, DeployError, DeviceStart, DevicePollResult } from "./types.js";
import archieConfig from "../../../../archie.config.json";

/** The seam the App (Task 10) fills: the library's stable identity plus the same site projection every
 *  other publish sink uses. `projectSite` returns the populated in-memory tree; staging copies it to disk. */
export interface DeploySource {
  /** The library that is open now, read at each deploy. `id` keys `archie:deploy:<id>`. */
  library: { id: string };
  /** Project the authored library into the static site tree (a `MemoryFilesystem`), exactly as
   *  publish-flows' `projectSite()` does — reuses the same media tiling / thumbnail path. */
  projectSite: (baseUrl: string) => Promise<Filesystem>;
}

/** A landed deploy. `manualPagesNeeded` is set (never thrown) when the commit pushed but GitHub Pages
 *  could not be auto-enabled — the author flips it on themselves (drives the `manual-pages` state).
 *  The rest: what GitHub still has from before. */
export type DeployResult = { url: string; commitSha: string; manualPagesNeeded?: boolean } & StillOnGitHub;

const KNOWN_KINDS: ReadonlySet<string> = new Set<DeployError["kind"]>([
  "expired", "denied", "device-flow-disabled", "network", "push", "gh",
]);

/** A value that already IS a typed DeployError (e.g. a `gh_push_tree` invoke rejection serialized from
 *  Rust) — pass it through untouched rather than re-wrapping and losing its `kind`/`status`. */
function isDeployError(e: unknown): e is DeployError {
  return typeof e === "object" && e !== null
    && typeof (e as { kind?: unknown }).kind === "string" && KNOWN_KINDS.has((e as { kind: string }).kind)
    && typeof (e as { message?: unknown }).message === "string";
}

function deployError(kind: DeployError["kind"], message: string, status?: number): DeployError {
  return status === undefined ? { kind, message } : { kind, message, status };
}

/** Normalize any thrown value to a typed DeployError. Already-typed rejections (Rust push errors) pass
 *  through; a GitHub REST failure maps to `gh` (carrying its status); anything else is a `push`-stage
 *  fault (local staging / fs). */
function toDeployError(e: unknown): DeployError {
  if (isDeployError(e)) return e;
  if (e instanceof GitHubPublishError) return deployError("gh", e.message, e.status);
  return deployError("push", e instanceof Error ? e.message : String(e));
}

/** Where a publish stages its site: a SIBLING of the library folder inside the app-data dir. The OS temp
 *  dir is outside the desktop capability's fs:scope (same reason as video-sidecar-bridge.ts). */
const STAGING_DIR = "deploy-staging";
/** This feature's own folders: `archie-deploy-<started, ms>-<random>`. Nothing else is ever swept. */
const STAGED_NAME = /^archie-deploy-(\d+)-[a-z0-9]+$/;
/** A leftover younger than this may belong to a push that outlived its window (View → Reload), which
 *  `liveStaging` cannot see. */
const STAGING_SWEEP_AGE_MS = 60 * 60_000;
/** Folder names of the publishes running in this window. */
const liveStaging = new Set<string>();

interface SiteFile {
  path: string;
  /** Parent directory, relative to the site root; "" is the root. */
  dir: string;
  file: FsFile;
}

/** Every file of the projected site. Bytes stay unread. Names are joined onto a real path later, and
 *  slugs are untrusted, so each one is checked here (.claude/rules/tauri-fs-seam.md). */
async function listSite(dir: FsDirectory, prefix = ""): Promise<SiteFile[]> {
  const out: SiteFile[] = [];
  for await (const { name, kind } of dir.entries()) {
    assertSafeSegment(name, "unsafe path segment");
    const path = prefix === "" ? name : `${prefix}/${name}`;
    if (kind === "file") out.push({ path, dir: prefix, file: await dir.getFile(name) });
    else out.push(...await listSite(await dir.getDirectory(name), path));
  }
  return out;
}

/** Remove folders that a crashed or closed session left behind; the OS never clears the app-data dir.
 *  Best-effort. Links are skipped at both levels, so only real folders of our own are removed. Listing
 *  the app-data dir itself is allowed by the `$HOME` scope (`$APPDATA/**` covers only its contents); an
 *  app-data dir outside the home folder is refused, and then nothing is swept. */
async function sweepStaleStaging(appData: string, sep: string): Promise<void> {
  try {
    const fsp = await import("@tauri-apps/plugin-fs");
    const ownFolder = (e: { isDirectory: boolean; isSymlink: boolean }) => e.isDirectory && !e.isSymlink;
    if (!(await fsp.readDir(appData)).some((e) => e.name === STAGING_DIR && ownFolder(e))) return;
    const home = appData + sep + STAGING_DIR;
    for (const entry of await fsp.readDir(home)) {
      const started = STAGED_NAME.exec(entry.name)?.[1];
      if (started === undefined || !ownFolder(entry) || liveStaging.has(entry.name)) continue;
      if (Date.now() - Number(started) > STAGING_SWEEP_AGE_MS) await removeStaging(home + sep + entry.name);
    }
  } catch {
    // A leftover costs disk space only; the next publish tries again.
  }
}

/** Copy the site into `root`. Rejects only after every started write has settled, so the caller can
 *  remove `root` and nothing lands in it afterwards. */
async function stageSite(root: string, sep: string, files: SiteFile[]): Promise<void> {
  const fsp = await import("@tauri-apps/plugin-fs");
  const abs = (path: string) => root + sep + path.replaceAll("/", sep);
  await fsp.mkdir(root, { recursive: true });
  for (const dir of new Set(files.map((f) => f.dir))) {
    if (dir !== "") await fsp.mkdir(abs(dir), { recursive: true });
  }
  // mapLimit rejects while sibling writes are still running, so failures are held until it resolves.
  let failure: { error: unknown } | undefined;
  await mapLimit(files, PUBLISH_CONCURRENCY, async ({ path, file }) => {
    if (failure) return;
    try {
      // writeFile for text too: the capability grants write_file and not write_text_file.
      await fsp.writeFile(abs(path), new Uint8Array(await file.readable()));
    } catch (error) {
      failure ??= { error };
    }
  });
  if (failure) throw failure.error;
}

/** Best-effort: a cleanup failure must never mask the deploy outcome. A later publish sweeps the rest. */
async function removeStaging(dir: string): Promise<void> {
  try {
    const fsp = await import("@tauri-apps/plugin-fs");
    await fsp.remove(dir, { recursive: true });
  } catch {
    // Deliberately silent: the deploy's own result or error is what the author needs.
  }
}

/** Stage `files` in a fresh folder, run `use` on it, and remove the folder however that ends. */
async function withStagedSite<T>(files: SiteFile[], use: (dir: string) => Promise<T>): Promise<T> {
  const { appDataDir, join, sep } = await import("@tauri-apps/api/path");
  const appData = await appDataDir();
  const name = `archie-deploy-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const root = await join(appData, STAGING_DIR, name);
  liveStaging.add(name);
  try {
    await sweepStaleStaging(appData, sep());
    await stageSite(root, sep(), files);
    return await use(root);
  } finally {
    await removeStaging(root);
    liveStaging.delete(name);
  }
}

/** The single-pack push (Q-13): hand the staged dir + target + token to the Rust `gh_push_tree` command,
 *  which stages, root-commits, and force-pushes `gh-pages` in one pack. Rejections are already typed
 *  DeployErrors (serialized from Rust). */
async function pushTree(dir: string, target: DeployTarget, token: string): Promise<{ commitSha: string }> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<{ commitSha: string }>("gh_push_tree", { dir, owner: target.owner, repo: target.repo, branch: target.branch, token });
}



/**
 * Build the deploy half of the publish flow over a given source. Returned `deployToPages` keeps the
 * Task-8 contract signature; `session`/`target` come from the sign-in + naming steps (Tasks 9-11).
 */
export function createDeployFlows(source: DeploySource) {
  /**
   * Stage the projected library on disk, ensure the repo, pack-push it, and enable Pages — then
   * return the live URL. Phases emit in order `staging → creating-repo → pushing → enabling-pages`. The
   * staged copy is removed on both success and failure. A Pages-enable failure resolves with
   * `manualPagesNeeded: true` (the commit already landed) rather than throwing.
   */
  async function deployToPages(
    session: DeploySession,
    target: DeployTarget,
    onProgress: (p: DeployProgress) => void,
  ): Promise<DeployResult> {
    // Desktop-only: the pack push is Rust behind Tauri. The UI (Task 10) never routes here on web.
    if (!isTauri()) {
      throw deployError("push", "Publishing to the web is only available in the Archie desktop app.");
    }

    const { id } = source.library; // another library can be opened before the deploy ends
    try {
      // 1. staging — project the library, check it against GitHub's limits, copy it to disk.
      onProgress({ phase: "staging" });
      // The destination is knowable BEFORE we stage — `pagesUrlFor` is a pure function of owner+repo —
      // so a first-ever deploy bakes real absolute ids too, not just a repeat one (which would find a
      // remembered URL). This is the whole reason publish stopped baking `archie.demo`.
      const url = pagesUrlFor(target.owner, target.repo);
      const projected = await source.projectSite(url);
      const files = await listSite(await projected.root());
      for (const { path, file } of files) assertGitHubAcceptsSize(path, await file.size());

      return await withStagedSite(files, async (dir) => {
        // 2. creating-repo — create the repo if absent; 'exists' (422) is fine, we push into it.
        onProgress({ phase: "creating-repo" });
        const repo = await ensureRepo(target.owner, target.repo, session.token);
        // Before the push, because the branch has the new site after it.
        const history = files.filter(({ path }) => isHistoryPage(path));
        const left = repo !== "exists" ? {} : await updateLeavesOnGitHub({ ...target, token: session.token },
          Object.fromEntries(await Promise.all(history.map(async ({ path, file }) => [path, { text: new TextDecoder().decode(await file.readable()) }] as const))), files.map((f) => f.path));

        // 3. pushing — one pack replaces gh-pages (Q-13).
        onProgress({ phase: "pushing" });
        const { commitSha } = await pushTree(dir, target, session.token);

        // 4. enabling-pages — best-effort; false means the commit landed but the author enables Pages.
        onProgress({ phase: "enabling-pages" });
        const pagesEnabled = await enablePagesFor(target.owner, target.repo, session.token, target.branch);

        rememberTarget(id, target, url);
        return { url, commitSha, ...(pagesEnabled ? {} : { manualPagesNeeded: true }), ...left };
      });
    } catch (e) {
      throw toDeployError(e);
    }
  }

  return { deployToPages };
}

// ---------------------------------------------------------------------------------------------------
// Machine seams (plan Task 13) — the three GitHub REST helpers the publish machine consumes as OPTIONAL
// injected deps: a new-site name pre-flight, the author's repo list for the update picker, and the
// manual-pages Pages recheck. Each takes the in-memory session (its token is a request CREDENTIAL only,
// never returned) and answers a single boolean/string[] the machine's transitions branch on. Kept here
// beside the deploy path (not in the session half) because they speak the same owner/repo/token REST as
// ensureRepo/enablePagesFor. TOKEN SAFETY (Q-12): no token appears in any return value.
// ---------------------------------------------------------------------------------------------------

/**
 * Pre-flight for a `new` publish: does `owner/repo` already exist under the account? The machine calls
 * this ONLY for a new site (never an update) so it never force-overwrites a repo the author didn't mean
 * to. `200 ⇒ true` (taken), `404 ⇒ false` (free); any other status is a real failure surfaced as a typed
 * `gh` DeployError (carrying the status) rather than a silent "free" that would risk clobbering.
 */
export async function checkRepoExists(session: DeploySession, target: DeployTarget): Promise<boolean> {
  const res = await fetch(`https://api.github.com/repos/${target.owner}/${target.repo}`, {
    headers: { Authorization: `Bearer ${session.token}`, Accept: "application/vnd.github+json" },
  });
  if (res.status === 200) return true;
  if (res.status === 404) return false;
  throw deployError("gh", "GitHub couldn't check that repository name. Try again in a moment.", res.status);
}

/**
 * The author's repositories (most-recently-pushed first), for the "update an existing site" picker. The
 * contract is a flat list of bare repo NAME strings — the picker filters and displays names, not objects.
 * A non-array body or an entry without a string `name` is dropped (defensive). A non-2xx is a typed `gh`
 * DeployError; the machine's `openPicker` swallows it to an empty list (the author can still go back).
 */
export async function listRepos(session: DeploySession): Promise<string[]> {
  const res = await fetch("https://api.github.com/user/repos?per_page=100&sort=pushed", {
    headers: { Authorization: `Bearer ${session.token}`, Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw deployError("gh", "GitHub couldn't list your repositories. Try again in a moment.", res.status);
  const body = (await res.json().catch(() => [])) as unknown;
  if (!Array.isArray(body)) return [];
  return body.map((r) => (r as { name?: unknown }).name).filter((n): n is string => typeof n === "string");
}

/**
 * The manual-pages fallback recheck ([I did it — recheck]): re-attempt the Pages enable and report
 * whether GitHub now serves our branch. Delegates to the same `enablePagesFor` the deploy path uses, so
 * the "never repoint an existing Pages config" invariant has ONE definition (201/409 ⇒ true).
 */
export async function recheckPages(session: DeploySession, target: DeployTarget): Promise<boolean> {
  return enablePagesFor(target.owner, target.repo, session.token, target.branch);
}

// ---------------------------------------------------------------------------------------------------
// Session half (plan Task 9) — GitHub device-flow sign-in + "stay signed in" (Q-12). The Rust commands
// (src-tauri/src/github/) own the two things a webview can't: the CORS-blocked device-flow endpoints and the token,
// which stays off the JS heap except for the in-memory DeploySession. These wrappers turn those commands
// into one awaitable sign-in, an honest persist, and a startup restore. TOKEN SAFETY: the token lives
// only in the returned DeploySession (memory) and the OS keyring (via gh_token_save) — never elsewhere.
// ---------------------------------------------------------------------------------------------------

/** This build's PUBLIC GitHub OAuth App client id (device flow needs no secret). Empty in the shipped
 *  config — a fork wires its own; see archie.config.json. Read once at module eval. */
const GITHUB_CLIENT_ID = ((archieConfig as { githubOAuthClientId?: string }).githubOAuthClientId ?? "").trim();

/**
 * Whether desktop device-flow sign-in is offered at all — false when this build ships no OAuth client id
 * (a fork without its own app gets NO broken "Sign in" button, per Q-12/PRFAQ fork-safety). The UI
 * (Tasks 10–13) gates the sign-in affordance on this.
 */
export const deviceFlowAvailable: boolean = GITHUB_CLIENT_ID !== "";

/** GitHub's login lookup — the one REST call the token identity needs after auth. 401 ⇒ the token is bad
 *  (used by restoreSession to distinguish a revoked token from a transient failure). The login is
 *  allowlist-checked (letters/digits/dash, plus underscore for Enterprise managed users) before it
 *  becomes `session.login` — it seeds `owner` in every constructed github.com / *.github.io URL, so a
 *  response smuggling separators (`evil.com/x`) is refused here, at the source (Archie-2139 review). */
async function fetchLogin(token: string): Promise<string> {
  const res = await fetch("https://api.github.com/user", {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
  });
  if (!res.ok) throw deployError("gh", "GitHub sign-in couldn't verify your account. Try signing in again.", res.status);
  const body = (await res.json().catch(() => null)) as { login?: string } | null;
  if (!body?.login || !/^[A-Za-z0-9_-]+$/.test(body.login))
    throw deployError("gh", "GitHub sign-in couldn't verify your account. Try signing in again.");
  return body.login;
}

/**
 * Sign in with GitHub's device flow: start the flow (Rust), surface the user code via `onCode` so the UI
 * can show "enter this code at github.com/login/device", then poll (Rust, blocks until the scholar
 * authorizes) and look up the login. Resolves an in-memory {@link DeploySession} — persistence is the
 * separate, opt-in {@link persistSession} (Q-12). Poll rejections are already typed
 * DeployErrors from Rust (`expired` / `denied` / …) and pass through unchanged.
 */
export async function signInWithGitHub(
  onCode: (c: { userCode: string; verificationUri: string; expiresIn: number }) => void,
): Promise<DeploySession> {
  if (!deviceFlowAvailable) {
    throw deployError("device-flow-disabled", "This build isn't configured for GitHub sign-in.");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  const start = await invoke<DeviceStart>("gh_device_start", { clientId: GITHUB_CLIENT_ID });
  // Surface the code immediately — the scholar acts on it while the poll below blocks.
  onCode({ userCode: start.userCode, verificationUri: start.verificationUri, expiresIn: start.expiresIn });
  const { token } = await invoke<DevicePollResult>("gh_device_poll", {
    clientId: GITHUB_CLIENT_ID,
    deviceCode: start.deviceCode,
    interval: start.interval,
    expiresIn: start.expiresIn, // the Rust deadline guard needs this — see github/device_flow.rs gh_device_poll.
  });
  const login = await fetchLogin(token);
  return { login, token };
}

/**
 * Persist the session token to the OS keyring ("stay signed in", Q-12). Returns the keyring outcome
 * honestly: `false` = the store was unavailable (the scholar signs in again next launch), NOT an error to
 * dialog about. The token reaches the keyring ONLY through this call.
 */
export async function persistSession(s: DeploySession): Promise<boolean> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<boolean>("gh_token_save", { token: s.token });
}

/**
 * Restore a previously-saved session at startup (Q-12). Loads the keyring token (Rust) and validates it
 * with a login lookup. NEVER throws — a signed-out startup is normal:
 *  - no token stored ⇒ null (no network).
 *  - token rejected (401, e.g. revoked) ⇒ forget it ({@link signOut}) and return null.
 *  - transient failure (offline, 5xx) ⇒ null WITHOUT clearing — the token may still be good next launch.
 * Web / non-Tauri ⇒ null.
 */
export async function restoreSession(): Promise<DeploySession | null> {
  if (!isTauri()) return null;
  const { invoke } = await import("@tauri-apps/api/core");
  const token = await invoke<string | null>("gh_token_load");
  if (!token) return null;
  try {
    const login = await fetchLogin(token);
    return { login, token };
  } catch (e) {
    if (isDeployError(e) && e.status === 401) await signOut(); // revoked → forget it
    return null; // any validation failure is a signed-out startup, never an error dialog
  }
}

/** Forget the stored token (sign out). A no-op when nothing is stored. */
export async function signOut(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("gh_token_clear");
}
