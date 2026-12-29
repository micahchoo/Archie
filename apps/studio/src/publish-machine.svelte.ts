// The "Publish to the web" dialog state machine (plan Task 10). The user-visible states + copy come
// STRAIGHT from docs/plans/GHPAGES-PUBLISH-UX.md §"Every dialog state" — this module OWNS the machine;
// Publish.svelte is a thin view over it.
//
// WHY a `.svelte.ts` and not just the component: studio tests run headless in the node env with NO DOM
// and no component-mounting library (vitest.config.ts `environment: "node"`), so a state machine trapped inside a
// `.svelte` template can't be driven in a test. The proven house pattern is logic-in-`.svelte.ts` +
// thin `.svelte` view (cf. library-meta.svelte.ts / .svelte.test.ts). It's also strictly SAFER per
// `.claude/rules/two-typescript-compilers.md`: `tsc --noEmit` skips `.svelte` but DOES typecheck a
// `.svelte.ts`, so the copy-heavy transition logic gets a type net the template can't have.
//
// The machine takes its platform seams as injected deps (signIn / deploy / openUrl / copy / onpublish /
// now) so the view wires the real deploy-flows (Task 13) while tests pass fakes. TOKEN SAFETY (Q-12): the token
// lives only inside the in-memory DeploySession this machine holds; it is never read into any copy,
// preview, or persisted target.

import { formatClock, pagesUrlFor } from "@render/core";
import type { GitHubTarget, GitHubPublishResult, PublishProgress, RemovedEntry } from "@render/core";
import type { DeploySession, DeployTarget, DeployProgress, DeployError } from "./deploy/types.js";
import type { DeployResult } from "./deploy/deploy-flows.svelte.js";
import { slugify } from "./slug.js";
import { parseRepoAddress } from "./github-links.js";

/** Every screen the dialog can show. `name-taken` / `repo-picker` are the existing-repo paths (Task 11);
 *  `update-confirm` is the return-visit one-click re-publish and `manual-pages` the org-policy fallback
 *  (Task 12). */
export type PublishState =
  | "intro-desktop"
  | "device-code"
  | "auth-expired"
  | "auth-cancelled"
  | "auth-config-error"
  | "update-confirm"
  | "name-site"
  | "name-taken"
  | "repo-picker"
  | "publishing"
  | "success"
  | "manual-pages"
  | "error"
  | "advanced";

/** States that represent real progress a close (Esc / scrim-click / the surface's own destination-chooser
 *  "‹ Back") must NOT discard (Archie-7d9b): a pending device code, an in-flight publish, or one that
 *  finished/failed while the surface was closed. `open()` resumes into these rather than recomputing the
 *  entry screen; the merged Publish surface reads this set too, to decide whether reopening should skip
 *  straight past the destination chooser into the wizard. */
const RESUMABLE_STATES: ReadonlySet<PublishState> = new Set<PublishState>([
  "device-code", "auth-expired", "publishing", "success", "manual-pages", "error",
]);
export function isResumableState(state: PublishState): boolean {
  return RESUMABLE_STATES.has(state);
}

/** Publish intent: `new` creates a fresh site (and must NOT clobber an existing repo — so it's pre-flight
 *  checked); `update` deliberately re-publishes into a repo the author already picked. */
export type PublishIntent = "new" | "update";

/** The platform seams the machine drives, injected so the view wires real deploy-flows and tests fake. */
export interface PublishMachineDeps {
  /** Running inside the Tauri desktop webview — the device flow only works here (CORS + keyring). */
  isTauriEnv: boolean;
  /** This build ships an OAuth client id — false hides "Continue with GitHub" (fork-safety, Q-12). */
  deviceFlowAvailable: boolean;
  /** Stable library identity: `title` seeds the default site name, `id` keys the remembered target. */
  library: { id: string; title: string };
  /** Where this library last deployed (Task 8 store) — prefills the return-visit target. */
  remembered?: { target: DeployTarget; url: string } | null;
  /** A session restored at startup (Task 13 wiring) — present ⇒ skip the intro straight to naming. */
  initialSession?: DeploySession | null;
  /** Device-flow sign-in: fires `onCode` before blocking on the poll, resolves the session or rejects
   *  a typed DeployError. Bound from `signInWithGitHub`. */
  signIn: (onCode: (c: { userCode: string; verificationUri: string; expiresIn: number }) => void) => Promise<DeploySession>;
  /** "Stay signed in" — save the token to the OS keyring; false = store unavailable (non-fatal, honest). */
  persistSession: (s: DeploySession) => Promise<boolean>;
  /** Sign out — forget the stored token (keyring clear). Bound from `signOut`; the return-visit
   *  "Sign out" affordance calls it, then the machine drops the in-memory session and shows the intro. */
  signOut: () => Promise<void>;
  /** The one-motion deploy (Task 8) — staging → repo → push → Pages, emitting progress. */
  deploy: (session: DeploySession, target: DeployTarget, onProgress: (p: DeployProgress) => void) => Promise<DeployResult>;
  /** Open a URL in the system browser (opener plugin on desktop). */
  openUrl: (url: string) => Promise<void>;
  /** Copy text to the clipboard (pre-copies the device code, copies the live URL). */
  copy: (text: string) => Promise<void>;
  /** Pre-flight: does this repo already exist under the account? Called ONLY for a `new` publish, so we
   *  never force-overwrite a repo the author didn't mean to (deploy force-replaces gh-pages). Optional —
   *  unwired, a `new` publish proceeds without the guard.
   *  `| undefined` is explicit (not just `?`) so the view can bind it through a live getter under
   *  `exactOptionalPropertyTypes` — a getter is always "present", so its value type must admit undefined. */
  checkRepoExists?: ((session: DeploySession, target: DeployTarget) => Promise<boolean>) | undefined;
  /** The author's existing repos (names), for the "update an existing site" picker
   *  (`GET /user/repos?per_page=100`, filtered client-side). Optional — unwired, the picker is unreachable.
   *  `| undefined` explicit for the same live-getter reason as `checkRepoExists` above. */
  listRepos?: ((session: DeploySession) => Promise<string[]>) | undefined;
  /** Re-attempt the Pages enable for the `manual-pages` fallback ([I did it — recheck]) — resolves true
   *  once GitHub reports the site enabled. Optional — unwired, the recheck button is hidden (the manual
   *  steps still stand). `| undefined` explicit for the same live-getter reason as `checkRepoExists`. */
  recheckPages?: ((session: DeploySession, target: DeployTarget) => Promise<boolean>) | undefined;
  /** Does this site show what Archie published? GitHub can refuse to say it (a token without the Pages permission). */
  siteAnswers?: (url: string) => Promise<boolean>;
  /** After each publish and recheck: is the site of this library on, or has the person a step left on GitHub? */
  onsite?: (libraryId: string, url: string, on: boolean) => void;
  /** The raw-token publish (publish-flows' publishToGitHub) — the advanced form's seam (the pre-Task-10
   *  flow folded in). Optional: unwired, the advanced screen's Publish button is disabled (the token
   *  form is the fallback when the device flow can't run — a fork with no publish engine offers nothing
   *  to press). `| undefined` explicit for the same live-getter reason as `checkRepoExists` above. */
  onpublish?: ((target: GitHubTarget, opts: { includeOriginals: boolean }, onProgress: (p: PublishProgress) => void) => Promise<GitHubPublishResult>) | undefined;
  /** The repository and branch that this library was last published to with a token, to fill the token form. */
  tokenRepo?: { owner: string; repo: string; branch?: string } | null;
  /** What a publish to this place takes away from it (render-core's `whatPublishRemoves`). It only reads. */
  whatGoes?: ((target: GitHubTarget) => Promise<RemovedEntry[]>) | undefined;
  /** Live gate wired by the view: true when a `block` preflight finding refuses the publish (render-core's
   *  blocksPublish is the single definition — this is its wiring, not a second predicate written here).
   *  Optional: unwired, no preflight gate. `| undefined` explicit for the same live-getter reason. */
  publishBlocked?: (() => boolean) | undefined;
  /** True while the library is still being measured, so it is not known yet if GitHub can take it. */
  checking?: boolean;
  /** How far the copy that is being built has come, in media items. */
  building?: { done: number; total: number } | null;
  /** Clock seam so the countdown is testable. Defaults to `Date.now`. */
  now?: () => number;
}

/** The ordered publish checklist. Maps `DeployProgress` phases to the design's stepped copy
 *  (GHPAGES-PUBLISH-UX §click-by-click step 6). */
const PUBLISH_STEPS: ReadonlyArray<{ phase: DeployProgress["phase"]; label: string }> = [
  { phase: "staging", label: "Getting your library ready…" },
  { phase: "creating-repo", label: "Creating your site's home on GitHub…" },
  { phase: "pushing", label: "Uploading your library…" },
  { phase: "enabling-pages", label: "Switching your site on…" },
];

/** The same for the token form. The first step has no phase of its own: nothing is sent yet. */
const TOKEN_STEPS: ReadonlyArray<{ phase: PublishProgress["phase"] | null; label: string }> = [
  { phase: null, label: "Getting your library ready" },
  { phase: "comparing", label: "Checking what is on GitHub already" },
  { phase: "uploading", label: "Uploading the files" },
  { phase: "committing", label: "Adding them to the branch" },
  { phase: "enabling-pages", label: "Turning on GitHub Pages" },
];

/** `count` is there when it is known how far the step is. */
export type PublishStep = { label: string; status: "done" | "active" | "pending"; count?: { done: number; total: number; of: string; note?: string } };

function stepsAt(steps: ReadonlyArray<{ phase: string | null; label: string }>, phase: string | null, count: PublishStep["count"] | null): PublishStep[] {
  const cur = steps.findIndex((x) => x.phase === phase);
  return steps.map(({ label }, i) => ({ label, status: i < cur ? "done" : i === cur ? "active" : "pending", ...(i === cur && count ? { count } : {}) }));
}

/** Slugify a library title into a default GitHub repo / site name. Only the prefill seed;
 *  validateSiteName checks what the author types. */
export function slugifyTitle(title: string): string {
  return slugify(title, "my-library");
}

/** In-field validation for the site name: it's a bare GitHub repo name, so reject anything a pasted URL
 *  or `owner/repo` would carry (slashes, spaces, colons). GitHub repo names allow letters, numbers, and
 *  `. _ -` only. Empty is not an error here (the Publish button is separately disabled) — this only
 *  surfaces a message once the author has typed something wrong. */
export function validateSiteName(name: string): string {
  const n = name.trim();
  if (n === "") return "";
  if (!/^[A-Za-z0-9._-]+$/.test(n)) return "Enter just the name — no slashes, spaces, or full web addresses.";
  return "";
}

/** Plain-language copy for a deploy failure (GHPAGES-PUBLISH-UX §error-publish). `offerSignInAgain` is
 *  true only when GitHub rejected the token (401) — the recovery is a fresh sign-in, not a retry. */
export function errorCopyFor(err: DeployError): { message: string; offerSignInAgain: boolean } {
  switch (err.kind) {
    case "gh":
      if (err.status === 401)
        return { message: "GitHub didn't accept your sign-in — it may have expired or been signed out. Sign in again to keep going.", offerSignInAgain: true };
      if (err.status === 403)
        return { message: "GitHub turned this down. Your account may not have permission for this, or you've hit a rate limit — wait a moment and try again.", offerSignInAgain: false };
      if (err.status === 404)
        return { message: "GitHub couldn't find that repository. Check the name and try again.", offerSignInAgain: false };
      return { message: err.message || "GitHub couldn't finish the request. Try again in a moment.", offerSignInAgain: false };
    case "network":
      return { message: "Couldn't reach GitHub. Check your internet connection, then try again.", offerSignInAgain: false };
    case "push":
      return { message: err.message || "Something went wrong while uploading your library. Try publishing again.", offerSignInAgain: false };
    case "device-flow-disabled":
      return { message: "This build isn't set up for GitHub sign-in. Select “Use an access token instead” to publish.", offerSignInAgain: false };
    default:
      return { message: err.message || "Something went wrong. Try again.", offerSignInAgain: false };
  }
}

/** The LOAD-BEARING wall for what openExternal may hand the system browser (Archie-2139 review).
 *  The desktop opener capability's glob scope cannot pin a wildcard hostname: the plugin matches with
 *  glob's default options, where `*` crosses `/` (measured on glob 0.3.3, the pinned matcher:
 *  `https://*.github.io/**` matches `https://evil.com/x.github.io/y`). And several URLs reach the seam
 *  verbatim from REMOTE responses — the commit `html_url` from GitHub's REST API, the device-flow
 *  `verificationUri`, the login-derived Pages URL — so "our URLs are safe by construction" does not
 *  hold. The check that actually pins hosts is this one: https only, hostname exactly `github.com` /
 *  `docs.github.com`, or a single-label `*.github.io` (Pages hosts are exactly one label). The
 *  capability scope stays as defense-in-depth behind it. */
function isAllowedExternalUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false; // unparseable → refuse
  }
  if (u.protocol !== "https:") return false;
  const host = u.hostname.toLowerCase();
  return host === "github.com" || host === "docs.github.com" || /^[a-z0-9-]+\.github\.io$/.test(host);
}

/** Normalize any thrown value to a typed DeployError (deploy-flows already rejects typed; this guards
 *  the fake/unknown case in tests and defensive paths). */
function asDeployError(e: unknown): DeployError {
  if (typeof e === "object" && e !== null && typeof (e as { kind?: unknown }).kind === "string")
    return e as DeployError;
  return { kind: "push", message: e instanceof Error ? e.message : String(e) };
}

export function createPublishMachine(deps: PublishMachineDeps) {
  const now = deps.now ?? (() => Date.now());

  // The single $state container is never reassigned (only its fields), so cross-module reads stay live
  // through the getters below (the library-meta.svelte.ts rune rule).
  const s = $state<{
    state: PublishState;
    library: string; // the library that `owner`, `repo` and the screen are for
    session: DeploySession | null;
    code: { userCode: string; verificationUri: string; expiresIn: number } | null;
    expiresAt: number;
    tick: number; // bumped by the view's 1s interval so `remainingSeconds` recomputes reactively
    owner: string;
    repo: string;
    intent: PublishIntent;
    updateTargetRepo: string; // the repo an explicit "update existing" locked onto — editing away from it reverts to `new`
    repoList: string[]; // the author's repos, loaded for the picker
    repoFilter: string; // client-side filter over repoList
    staySignedIn: boolean;
    progress: DeployProgress | null;
    result: DeployResult | null;
    error: DeployError | null;
    persistFailed: boolean; // "couldn't stay signed in" — surfaced on success, non-fatal
    recheckPending: boolean; // manual-pages: a [recheck] round-trip is in flight
    recheckSaysOff: boolean; // manual-pages: the last recheck came back "still not on" (honest, non-fatal)
    going: RemovedEntry[] | null; // what the next publish takes away; null = not looked at, or could not
    openUrlFailed: boolean; // the last "open in browser" was rejected (Archie-2139) — honest, non-fatal
    // --- advanced (token) form state (the pre-Task-10 flow, folded into the machine) ---
    // `token` here is THE SECRET: held only for the duration of ONE publish and dropped on success,
    // error, AND close (the token-secret lifecycle). It is distinct from the device-flow session token
    // above and never read into any copy, preview, or persisted target (Q-12).
    advanced: {
      library: string | null; // the library that the names are for; null = the form was never filled
      address: string; // the repository, as the person typed or pasted it
      branch: string; // which branch to publish onto ("gh-pages" default)
      token: string; // the paste-in PAT
      includeOriginals: boolean; // opt-in: ship preserved source originals for citation
      phase: "idle" | "publishing" | "done" | "error";
      commitUrl: string;
      pagesUrl: string; // visitor-facing URL, returned by publishToGitHub (project- vs user-site aware)
      historyGone: boolean; // the update took earlier versions or deleted notes off the site
      olderFiles: boolean; // or only an older wording or a file
      error: string;
      progress: PublishProgress | null; // live step from onpublish while publishing
    };
  }>({
    state: "intro-desktop",
    library: deps.library.id,
    session: null,
    code: null,
    expiresAt: 0,
    tick: 0,
    owner: "",
    repo: "",
    intent: "new",
    updateTargetRepo: "",
    repoList: [],
    repoFilter: "",
    staySignedIn: true,
    progress: null,
    result: null,
    error: null,
    persistFailed: false,
    recheckPending: false,
    recheckSaysOff: false,
    going: null,
    openUrlFailed: false,
    advanced: {
      library: null,
      address: "",
      branch: "gh-pages",
      token: "",
      includeOriginals: false,
      phase: "idle",
      commitUrl: "",
      pagesUrl: "",
      historyGone: false,
      olderFiles: false,
      error: "",
      progress: null,
    },
  });

  /** Compute the opening screen from the runtime + any restored session (GHPAGES-PUBLISH-UX §states). A
   *  signed-in return visit to a library that has published before opens straight on the one-click
   *  `update-confirm`; a signed-in first publish opens on naming; signed-out opens the intro. A browser has only the token form. */
  function computeInitial(): PublishState {
    if (!deps.isTauriEnv) return "advanced"; // device flow is CORS-impossible in a browser tab
    if (deps.initialSession) return deps.remembered ? "update-confirm" : "name-site";
    return "intro-desktop";
  }

  const isOtherLibrary = (): boolean => s.library !== deps.library.id;

  function seedTarget(): void {
    s.library = deps.library.id;
    s.owner = s.session?.login ?? deps.remembered?.target.owner ?? "";
    s.repo = deps.remembered?.target.repo ?? slugifyTitle(deps.library.title);
    // A remembered target is a repo the author has already published to — updating it is the intent, so
    // don't pre-flight it as "name taken". A fresh library slugs to a `new` site.
    if (deps.remembered) { s.intent = "update"; s.updateTargetRepo = s.repo; }
    else { s.intent = "new"; s.updateTargetRepo = ""; }
  }

  function targetOf(): DeployTarget {
    return { owner: s.owner.trim(), repo: s.repo.trim(), branch: "gh-pages" };
  }

  function goToNameSite(): void {
    seedTarget();
    s.state = "name-site";
  }

  /** (Re)compute the opening state — call when the dialog opens. Session-resumable (Archie-7d9b): if
   *  we're sitting on real progress (a pending device code, an in-flight publish, or one that finished or
   *  failed while the surface was closed), stay there instead of recomputing the entry screen — a close
   *  mid-auth is a clean, non-destructive cancel, not a reset. An expired device code is the one resumable
   *  state that itself transitions, to the plain start-again sentinel. A result stays only for the library
   *  that it is of. */
  function open(): void {
    if (tokenResultPending()) {
      // A publish goes on when the box is closed, so the next visit shows it, or how it ended.
      if (s.advanced.phase === "publishing" || s.advanced.library === deps.library.id) return;
      s.advanced.phase = "idle"; // it ended, and it was of another library
    }
    fillTokenForm();
    s.openUrlFailed = false; // click-scoped feedback — a reopen never shows a stale "couldn't open" note
    const isResult = s.state === "success" || s.state === "manual-pages" || s.state === "error";
    if (isResumableState(s.state) && !(isResult && isOtherLibrary())) {
      if (s.state === "device-code" && s.code && now() >= s.expiresAt) s.state = "auth-expired";
      if (deps.initialSession) s.session = deps.initialSession;
      return;
    }
    s.error = null;
    s.progress = null;
    s.result = null;
    s.recheckPending = false;
    s.recheckSaysOff = false;
    if (deps.initialSession) s.session = deps.initialSession;
    startAgain();
  }
  const tokenResultPending = (): boolean => s.state === "advanced" && s.advanced.phase !== "idle";
  /** The names that a person typed stay between visits, but only for the library that they typed them for. */
  function fillTokenForm(): void {
    if (s.advanced.library === deps.library.id) return;
    const { owner, repo, branch = "gh-pages" } = deps.tokenRepo ?? deps.remembered?.target ?? {};
    Object.assign(s.advanced, { library: deps.library.id, address: owner && repo ? `https://github.com/${owner}/${repo}` : "", branch, includeOriginals: false });
  }
  function startAgain(): void {
    s.library = deps.library.id;
    s.state = computeInitial();
    if (s.state === "name-site" || s.state === "update-confirm") seedTarget();
  }

  /** Acknowledge a finished attempt (success / manual-pages / error) and return to the normal entry screen
   *  for the next visit — called when the author explicitly dismisses the result (Done / Cancel on a
   *  terminal screen), as opposed to an Esc/close mid-flight, which must never clear anything. */
  function dismissResult(): void {
    s.result = null;
    s.error = null;
    s.openUrlFailed = false;
    startAgain();
  }

  /** Start (or restart) the device flow: surface the code, pre-copy it, then block on the poll and
   *  auto-advance to naming on success. Typed rejections route to the right recovery screen. */
  async function continueWithGitHub(): Promise<void> {
    s.error = null;
    s.openUrlFailed = false;
    try {
      const session = await deps.signIn((c) => {
        s.code = c;
        s.expiresAt = now() + c.expiresIn * 1000;
        s.tick = 0;
        s.state = "device-code";
        void deps.copy(c.userCode).catch(() => {}); // pre-copy is a courtesy — a clipboard denial is silent
      });
      s.session = session;
      goToNameSite();
    } catch (e) {
      const err = asDeployError(e);
      if (err.kind === "denied") s.state = "auth-cancelled";
      // The code died — show the plain start-again sentinel (Archie-7d9b), never silently re-mint. A
      // silent restart here (the old behavior) swaps the visible code out from under an author who's
      // still looking at it, AND — worse — turns a closed surface into a background re-mint loop: since
      // this poll runs independently of the component's lifecycle, an abandoned auth attempt would keep
      // calling deps.signIn() again every ~15min for as long as the app stays open (an unbounded
      // gh_device_start rate-limit risk), and because each re-mint refreshes `expiresAt`, open()'s own
      // client-side expiry check could never fire — the code always LOOKED fresh, never actually was.
      else if (err.kind === "expired") { s.code = null; s.state = "auth-expired"; }
      else if (err.kind === "device-flow-disabled") { s.error = err; s.state = "auth-config-error"; }
      else { s.error = err; s.state = "error"; }
    }
  }

  /** Open an external URL in the system browser (Archie-2139). The ONE seam every browser-open goes
   *  through — "Open my site", the device page, and the view's secondary anchors (commit / Pages
   *  settings / custom-domain docs) on desktop. A rejection (e.g. the opener capability scope refusing
   *  the URL) is surfaced as the non-fatal `openUrlFailed` status — the persistFailed family, honest and
   *  visible — never a silent `.catch(() => {})`: the old swallow made a scope miss look like a dead
   *  button. TOKEN SAFETY (Q-12): every URL routed here is token-free by construction (site/commit/
   *  settings URLs from owner+repo, GitHub's own doc/login pages). */
  async function openExternal(url: string): Promise<void> {
    s.openUrlFailed = false;
    if (!isAllowedExternalUrl(url)) {
      s.openUrlFailed = true; // refused, honestly — same non-fatal note as an opener rejection
      return;
    }
    try {
      await deps.openUrl(url);
    } catch {
      s.openUrlFailed = true;
    }
  }

  /** Open github.com/login/device in the system browser for the user to enter the code. */
  async function openDevicePage(): Promise<void> {
    if (s.code) await openExternal(s.code.verificationUri);
  }

  /** Copy the device code again (the [Copy code] button; it was already pre-copied on entry). */
  async function copyCode(): Promise<void> {
    if (s.code) await deps.copy(s.code.userCode).catch(() => {});
  }

  /** From auth-cancelled: the old code is dead and non-reusable, so this is a full restart. */
  function retryAuth(): void {
    s.code = null;
    void continueWithGitHub();
  }

  function openAdvanced(): void { s.state = "advanced"; }
  function backToIntro(): void { s.state = computeInitial(); }

  // --- advanced (token) form (the pre-Task-10 flow, folded into the machine) ---

  const tokenPlace = () => parseRepoAddress(s.advanced.address);
  const tokenTarget = (): GitHubTarget => {
    const { owner = "", repo = "" } = tokenPlace() ?? {};
    return { owner, repo, branch: s.advanced.branch.trim() || "gh-pages", token: s.advanced.token.trim() };
  };

  /** The place that the screen would publish to, once all of it is known. A new site of the desktop app has no
   *  place yet: Archie makes it. */
  function placeOnScreen(): GitHubTarget | null {
    if (s.state === "advanced") {
      const target = tokenTarget();
      return target.owner && target.token ? target : null;
    }
    const isThere = s.state === "update-confirm" || s.state === "name-taken" || (s.state === "name-site" && s.intent === "update");
    return s.session && isThere ? { ...targetOf(), token: s.session.token } : null;
  }
  let looks = 0; // an answer counts only while its question is the last one
  function forgetPlace(): void { looks++; s.going = null; }
  /** Read what the next publish takes away, to name it before the press. When GitHub does not say, `going` stays
   *  null: the screen then gives the general warning, and the publish is not held up. */
  async function lookAtPlace(): Promise<void> {
    forgetPlace();
    const target = placeOnScreen(), look = looks;
    if (!target || !deps.whatGoes) return;
    try {
      const going = await deps.whatGoes(target);
      if (look === looks) s.going = going;
    } catch (e) {
      console.warn("Publish: couldn't look at what is online now", e);
    }
  }

  /** Run the raw-token publish. The secret lives only for the duration of ONE publish. A no-op when the
   *  seam is unwired. */
  async function publishAdvanced(): Promise<void> {
    const onpub = deps.onpublish;
    if (!onpub) return;
    s.advanced.phase = "publishing";
    s.advanced.error = "";
    s.advanced.progress = null;
    try {
      const target = tokenTarget(), libraryId = s.advanced.library ?? deps.library.id;
      s.advanced.token = ""; // the form keeps no copy while the publish runs, nor after it, however it ends
      const res = await onpub(target, { includeOriginals: s.advanced.includeOriginals }, (p) => (s.advanced.progress = p));
      s.advanced.commitUrl = res.commitUrl;
      s.advanced.pagesUrl = res.pagesUrl;
      await siteIsOn(libraryId, res.pagesUrl, res.pagesEnabled);
      s.advanced.historyGone = res.historyGone === true;
      s.advanced.olderFiles = res.olderFiles === true;
      s.advanced.phase = "done";
    } catch (e) {
      s.advanced.error = e instanceof Error ? e.message : "Couldn't publish. Check the repository name and that your token has Contents and Pages write access.";
      s.advanced.phase = "error";
    }
  }

  /** Drop the token-form secret + reset its phase — the view calls this on surface close. The paste-in
   *  token is never retained past the close that hides the form, and a finished/failed attempt's screen
   *  must not re-appear on a later visit (phase back to `idle`; the result fields stay readable until
   *  the next publish overwrites them, matching the pre-fold behavior). A publish that still runs is not
   *  a finished attempt: it stays, and `open` returns to it. */
  function resetAdvanced(): void {
    s.advanced.token = "";
    if (s.advanced.phase === "publishing") return;
    s.advanced.phase = "idle";
    s.advanced.progress = null;
  }

  /** Publish from the name step. A `new` site is pre-flight checked so we never force-overwrite an
   *  existing repo (deploy replaces gh-pages wholesale) — a hit routes to `name-taken`. An `update`
   *  goes straight through (the author already chose that repo). */
  async function publish(): Promise<void> {
    if (isOtherLibrary()) return startAgain(); // "Try again" after another library was opened: the name is of the old one
    if (!s.session || validateSiteName(s.repo) !== "" || s.repo.trim() === "") return;
    if (s.intent === "new" && deps.checkRepoExists) {
      s.error = null;
      let exists: boolean;
      try {
        exists = await deps.checkRepoExists(s.session, targetOf());
      } catch (e) {
        // Can't verify the name is free → don't risk clobbering. Surface it instead of pushing blind.
        s.error = asDeployError(e);
        s.state = "error";
        return;
      }
      if (exists) { s.state = "name-taken"; return; }
    }
    await runDeploy();
  }

  async function siteIsOn(libraryId: string, url: string, enabled: boolean): Promise<boolean> {
    const on = enabled || (await deps.siteAnswers?.(url)) === true;
    deps.onsite?.(libraryId, url, on);
    return on;
  }

  /** Persist (if opted in), then run the one-motion deploy. Assumes the name is settled + safe to write. */
  async function runDeploy(): Promise<void> {
    if (!s.session) return;
    if (isOtherLibrary()) return startAgain();
    const session = s.session, libraryId = s.library;
    s.state = "publishing";
    s.progress = null;
    s.error = null;
    s.persistFailed = false;
    s.openUrlFailed = false;
    if (s.staySignedIn) {
      // Best-effort, non-fatal: a keyring miss just means re-auth next launch (deploy-flows contract).
      const ok = await deps.persistSession(session).catch(() => false);
      s.persistFailed = !ok;
    }
    try {
      const res = await deps.deploy(s.session, targetOf(), (p) => (s.progress = p));
      s.result = res;
      // The commit landed. If GitHub couldn't auto-enable Pages (org policy / private repo), the author
      // flips one switch themselves — a full `manual-pages` screen, not a footnote on success.
      s.state = (await siteIsOn(libraryId, res.url, !res.manualPagesNeeded)) ? "success" : "manual-pages";
    } catch (e) {
      s.error = asDeployError(e);
      s.state = "error";
    }
  }

  // --- existing-repo paths (name-taken + picker) ---

  /** From name-taken: keep creating a new site — go back to the name field to pick another. */
  function useNewName(): void {
    s.intent = "new";
    s.updateTargetRepo = "";
    s.state = "name-site";
  }

  /** Deploy into the named repo as a deliberate update: from name-taken, or [Publish update] on the return
   *  visit. No name-taken pre-flight — that guard exists only to protect a NEW site from clobbering a
   *  stranger's repo; here the author means to overwrite this one. */
  function updateExisting(): void {
    s.intent = "update";
    s.updateTargetRepo = s.repo.trim();
    void runDeploy();
  }

  /** Open the "update a different existing site" picker — load the author's repos, then show the list. */
  async function openPicker(): Promise<void> {
    if (!s.session || !deps.listRepos) return;
    s.repoFilter = "";
    try {
      s.repoList = await deps.listRepos(s.session);
    } catch {
      s.repoList = []; // an empty list is honest; the author can still go back and type a name
    }
    s.state = "repo-picker";
  }

  /** Choose an existing repo from the picker → update it (back to the name step to confirm + preview). */
  function chooseRepo(name: string): void {
    s.repo = name;
    s.intent = "update";
    s.updateTargetRepo = name;
    s.state = "name-site";
  }

  // --- return visit: update-confirm (Task 12) ---

  /** "Sign out" — forget the stored token, drop the in-memory session, and return to the signed-out intro.
   *  The keyring clear is best-effort (a failure still signs the author out of this session). */
  async function doSignOut(): Promise<void> {
    await deps.signOut().catch(() => {});
    s.session = null;
    s.code = null;
    s.state = "intro-desktop"; // signed out ⇒ the intro, regardless of a stale live `initialSession` dep
  }

  // --- fallback: manual-pages (Task 12) ---

  /** [I did it — recheck] on the manual-pages fallback: re-attempt the Pages enable. Success promotes to
   *  the live-site screen; "still not on" is surfaced honestly (the author may need another moment) rather
   *  than thrown. A no-op if the recheck seam is unwired. */
  async function recheck(): Promise<void> {
    if (!s.session || !deps.recheckPages) return;
    s.recheckPending = true;
    s.recheckSaysOff = false;
    try {
      const enabled = await deps.recheckPages(s.session, targetOf());
      if (enabled) {
        if (s.result) {
          s.result = { ...s.result, manualPagesNeeded: false };
          deps.onsite?.(s.library, s.result.url, true);
        }
        s.state = "success";
      } else {
        s.recheckSaysOff = true;
      }
    } catch {
      s.recheckSaysOff = true; // a transient recheck failure is not the author's problem to debug
    } finally {
      s.recheckPending = false;
    }
  }

  /** From an error screen: retry the deploy (or, after a 401, this is wired to sign-in-again in the view). */
  function retryPublish(): void {
    if (s.session) void publish();
    else s.state = "intro-desktop";
  }

  /** After a 401: the token was rejected — restart the device flow. */
  function signInAgain(): void {
    s.session = null;
    s.code = null;
    void continueWithGitHub();
  }

  async function openSite(): Promise<void> {
    if (s.result) await openExternal(s.result.url);
  }
  async function copyLink(): Promise<void> {
    if (s.result) await deps.copy(s.result.url).catch(() => {});
  }

  /** Advance the countdown clock (the view calls this once a second while on device-code). */
  function tick(): void { s.tick++; }

  return {
    // --- reactive reads (live through getters, per the cross-module rune rule) ---
    get state(): PublishState { return s.state; },
    /** The next visit must return to the screen that the person left: see `open`. */
    get resumable(): boolean { return isResumableState(s.state) || tokenResultPending(); },
    get code() { return s.code; },
    get session(): DeploySession | null { return s.session; },
    get owner(): string { return s.owner; },
    set owner(v: string) { s.owner = v; },
    get repo(): string { return s.repo; },
    // Editing the name away from an explicitly-chosen update target reverts intent to `new` (so it's
    // re-checked before we'd overwrite a different repo).
    set repo(v: string) { s.repo = v; if (v.trim() !== s.updateTargetRepo) s.intent = "new"; },
    get intent(): PublishIntent { return s.intent; },
    get staySignedIn(): boolean { return s.staySignedIn; },
    set staySignedIn(v: boolean) { s.staySignedIn = v; },
    get repoFilter(): string { return s.repoFilter; },
    set repoFilter(v: string) { s.repoFilter = v; },
    get result(): DeployResult | null { return s.result; },
    get persistFailed(): boolean { return s.persistFailed; },
    get recheckPending(): boolean { return s.recheckPending; },
    get recheckSaysOff(): boolean { return s.recheckSaysOff; },
    /** The last browser-open was rejected (Archie-2139) — the view shows an honest, non-fatal note. */
    get openUrlFailed(): boolean { return s.openUrlFailed; },

    /** GitHub's per-repo Pages settings deep link — the manual-pages fallback sends the author here. */
    get pagesSettingsUrl(): string { return `https://github.com/${s.owner.trim()}/${s.repo.trim()}/settings/pages`; },
    /** Whether the [I did it — recheck] button is offered (the recheck seam is wired). */
    get canRecheck(): boolean { return !!deps.recheckPages; },

    /** Whether the "Continue with GitHub" affordance is offered at all (desktop + configured). */
    get canContinueWithGitHub(): boolean { return deps.isTauriEnv && deps.deviceFlowAvailable; },

    /** Seconds left on the device code, mm:ss-ready. Reads `s.tick` so the view's interval refreshes it. */
    get remainingSeconds(): number {
      s.tick; // reactive dependency — recompute each tick
      return Math.max(0, Math.ceil((s.expiresAt - now()) / 1000));
    },
    get countdownLabel(): string {
      return formatClock(this.remainingSeconds);
    },

    /** The publish checklist with per-step status, for the stepped `publishing` UI. */
    get steps(): PublishStep[] {
      const phase = s.progress?.phase ?? "staging";
      return stepsAt(PUBLISH_STEPS, phase, phase === "staging" && deps.building ? { ...deps.building, of: "items" } : null);
    },

    /** Plain-language error copy + whether to offer "Sign in again" (401 only). */
    get errorCopy(): { message: string; offerSignInAgain: boolean } {
      return s.error ? errorCopyFor(s.error) : { message: "", offerSignInAgain: false };
    },

    // --- name-site (Task 11) ---

    /** Validation message for the current site name ("" when valid or still empty). */
    get nameError(): string { return validateSiteName(s.repo); },
    /** Whether the name is publishable (non-empty + valid). */
    get canPublish(): boolean { return s.repo.trim() !== "" && this.nameError === ""; },

    /** The live "Your site will live at ___" preview (GHPAGES-PUBLISH-UX §name-site). `isUserSite` is the
     *  `{login}.github.io` root-site case; otherwise it's a project site at `/{repo}/` and `userSiteName`
     *  is the tip ("name it {login}.github.io to publish to your top-level address"). Null until both the
     *  owner and a valid name are known. */
    get sitePreview(): { url: string; isUserSite: boolean; userSiteName: string } | null {
      const owner = (s.owner.trim() || s.session?.login || "").trim();
      const repo = s.repo.trim();
      if (owner === "" || repo === "" || this.nameError !== "") return null;
      return {
        url: pagesUrlFor(owner, repo),
        isUserSite: repo.toLowerCase() === `${owner.toLowerCase()}.github.io`,
        userSiteName: `${owner}.github.io`,
      };
    },

    // --- picker (Task 11) ---

    /** The author's repos filtered by the picker's search box. */
    get filteredRepos(): string[] {
      const q = s.repoFilter.trim().toLowerCase();
      return q === "" ? s.repoList : s.repoList.filter((r) => r.toLowerCase().includes(q));
    },

    /** What the next publish takes away from the place on the screen; null when that is not known. */
    get going(): RemovedEntry[] | null { return s.going; },
    /** Changes when the screen names another place. Not the token: this is safe to show. */
    get place(): string {
      const p = placeOnScreen();
      return p ? `${p.owner}/${p.repo}@${p.branch}` : "";
    },

    // --- advanced (token) form ---

    get advAddress(): string { return s.advanced.address; },
    set advAddress(v: string) { s.advanced.address = v; },
    get advOwner(): string { return tokenPlace()?.owner ?? ""; },
    get advRepo(): string { return tokenPlace()?.repo ?? ""; },
    get advBranch(): string { return s.advanced.branch; },
    set advBranch(v: string) { s.advanced.branch = v; },
    get advToken(): string { return s.advanced.token; },
    set advToken(v: string) { s.advanced.token = v; },
    get advIncludeOriginals(): boolean { return s.advanced.includeOriginals; },
    set advIncludeOriginals(v: boolean) { s.advanced.includeOriginals = v; },
    get advPhase(): "idle" | "publishing" | "done" | "error" { return s.advanced.phase; },
    get advCommitUrl(): string { return s.advanced.commitUrl; },
    get advPagesUrl(): string { return s.advanced.pagesUrl; },
    /** Did the publish that just ended take earlier versions or deleted notes off the site? On either path. */
    get historyGone(): boolean { return s.state === "advanced" ? s.advanced.historyGone : s.result?.historyGone === true; },
    get olderFiles(): boolean { return s.state === "advanced" ? s.advanced.olderFiles : s.result?.olderFiles === true; },
    get advErrorMsg(): string { return s.advanced.error; },
    /** "" while the field is empty: the button says that the address is missing. */
    get advAddressError(): string {
      return s.advanced.address.trim() && !tokenPlace() ? "This is not the address of a repository. It looks like https://github.com/your-name/my-library." : "";
    },
    /** Why the token form cannot publish now, in words for the person; "" when it can. The form shows it
     *  beside the button. A blocker comes first, because nothing in the form can repair it. */
    get advWhyNot(): string {
      if (deps.publishBlocked?.()) return "Publishing is off until the files above are replaced.";
      if (this.advAddressError !== "") return "Correct the address of the repository first.";
      if (!tokenPlace()) return "Paste the address of the repository first.";
      if (!s.advanced.token.trim()) return "Paste the access token to publish.";
      return deps.checking ? "Checking the size of your library…" : "";
    },
    get advCanPublish(): boolean { return s.advanced.phase !== "publishing" && this.advWhyNot === ""; },
    /** The site's address, once both names are in. */
    get advSiteUrl(): string {
      const at = tokenPlace();
      return at ? pagesUrlFor(at.owner, at.repo) : "";
    },
    /** Where the author flips Pages on if the token couldn't (private repo / token without Pages scope). */
    get advPagesSettingsUrl(): string {
      return `https://github.com/${this.advOwner}/${this.advRepo}/settings/pages`;
    },
    /** The steps of a publish with a token. The upload says what it SKIPS as well: a publish that sends 3 of
     *  4,132 files and one that sends all of them look the same without it (Archie-53e3). */
    get advSteps(): PublishStep[] {
      const p = s.advanced.progress;
      return stepsAt(TOKEN_STEPS, p?.phase ?? null,
        p?.phase === "uploading" ? { done: p.done, total: p.total, of: "files", ...(p.unchanged > 0 ? { note: `${p.unchanged.toLocaleString()} are there already` } : {}) }
        : !p && deps.building ? { ...deps.building, of: "items" } : null);
    },

    // --- transitions ---
    open,
    continueWithGitHub,
    openExternal,
    openDevicePage,
    copyCode,
    retryAuth,
    openAdvanced,
    backToIntro,
    forgetPlace,
    lookAtPlace,
    publishAdvanced,
    resetAdvanced,
    publish,
    retryPublish,
    signInAgain,
    openSite,
    copyLink,
    tick,
    useNewName,
    updateExisting,
    openPicker,
    chooseRepo,
    signOut: doSignOut,
    recheck,
    dismissResult,
  };
}
