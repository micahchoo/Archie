import { describe, it, expect, vi } from "vitest";

// State-machine tests for the "Publish to the web" dialog (plan Task 10). The machine lives in
// publish-machine.svelte.ts so it's drivable headlessly in the node test env (the studio suite has no
// DOM / component-mount harness — cf. library-meta.svelte.test.ts). We drive it with fake platform
// seams and assert the transitions GHPAGES-PUBLISH-UX §"Every dialog state" specifies.
const { createPublishMachine, slugifyTitle, errorCopyFor, validateSiteName, isResumableState } = await import("./publish-machine.svelte.js");
type DeploySession = import("./deploy/types.js").DeploySession;
type DeployProgress = import("./deploy/types.js").DeployProgress;
type DeployTarget = import("./deploy/types.js").DeployTarget;
type GitHubTarget = import("@render/core").GitHubTarget;
type GitHubPublishResult = import("@render/core").GitHubPublishResult;
type PublishProgress = import("@render/core").PublishProgress;
type Deps = Parameters<typeof createPublishMachine>[0];

const SESSION: DeploySession = { login: "micah", token: "gho_secret" };
const flush = () => new Promise<void>((r) => setTimeout(r, 0));

function makeDeps(over: Partial<Deps> = {}): Deps {
  return {
    isTauriEnv: true,
    deviceFlowAvailable: true,
    library: { id: "lib1", title: "Voynich Folios" },
    remembered: null,
    initialSession: null,
    signIn: async (onCode) => {
      onCode({ userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresIn: 900 });
      return SESSION;
    },
    persistSession: async () => true,
    signOut: async () => {},
    deploy: async () => ({ url: "https://micah.github.io/voynich-folios/", commitSha: "abc123" }),
    openUrl: async () => {},
    copy: async () => {},
    now: () => 1_000_000,
    ...over,
  };
}

/** A signIn whose resolution the test controls, so `device-code` is observable before it settles. */
function deferredSignIn() {
  let resolve!: (s: DeploySession) => void;
  let reject!: (e: unknown) => void;
  const signIn: Deps["signIn"] = (onCode) =>
    new Promise<DeploySession>((res, rej) => {
      resolve = res;
      reject = rej;
      onCode({ userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresIn: 900 });
    });
  return { signIn, resolve: (s: DeploySession) => resolve(s), reject: (e: unknown) => reject(e) };
}

/** A deploy whose progress + resolution the test controls, to inspect the stepped checklist. */
function deferredDeploy() {
  let onP!: (p: DeployProgress) => void;
  let resolve!: (r: { url: string; commitSha: string; manualPagesNeeded?: boolean }) => void;
  let reject!: (e: unknown) => void;
  const deploy: Deps["deploy"] = (_s, _t, onProgress) =>
    new Promise((res, rej) => {
      onP = onProgress;
      resolve = res;
      reject = rej;
    });
  return { deploy, progress: (p: DeployProgress) => onP(p), resolve: (r: Parameters<typeof resolve>[0]) => resolve(r), reject: (e: unknown) => reject(e) };
}

/** An advanced token publish whose progress + resolution the test controls (the `onpublish` seam). */
function deferredAdvancedPublish() {
  let onP!: (p: PublishProgress) => void;
  let resolve!: (r: GitHubPublishResult) => void;
  let reject!: (e: unknown) => void;
  let target!: GitHubTarget;
  let opts!: { includeOriginals: boolean };
  const onpublish: NonNullable<Deps["onpublish"]> = (t, o, onProgress) =>
    new Promise<GitHubPublishResult>((res, rej) => {
      target = t;
      opts = o;
      onP = onProgress;
      resolve = res;
      reject = rej;
    });
  return {
    onpublish,
    progress: (p: PublishProgress) => onP(p),
    resolve: (r: GitHubPublishResult) => resolve(r),
    reject: (e: unknown) => reject(e),
    target: () => target,
    opts: () => opts,
  };
}

describe("publish machine — opening state", () => {
  it("web (!isTauri) opens on the token form, because GitHub sign-in cannot run there", () => {
    const m = createPublishMachine(makeDeps({ isTauriEnv: false }));
    m.open();
    expect(m.state).toBe("advanced");
    expect(m.canContinueWithGitHub).toBe(false);
  });

  it("desktop without an OAuth client id opens on intro-desktop but hides Continue-with-GitHub (advanced-only)", () => {
    const m = createPublishMachine(makeDeps({ deviceFlowAvailable: false }));
    m.open();
    expect(m.state).toBe("intro-desktop");
    expect(m.canContinueWithGitHub).toBe(false);
  });

  it("desktop, configured, signed out → intro-desktop with Continue-with-GitHub", () => {
    const m = createPublishMachine(makeDeps());
    m.open();
    expect(m.state).toBe("intro-desktop");
    expect(m.canContinueWithGitHub).toBe(true);
  });

  it("a session restored AFTER construction routes to name-site on reopen (live-getter deps)", () => {
    // The dialog is mounted for the app's lifetime, so the machine is built ONCE — but restoreSession
    // resolves late, so `initialSession` starts null and fills in after mount. Publish.svelte reads the
    // dep through a getter; a snapshot captured at construction would leave a late-signed-in author stuck
    // on intro-desktop (the Q-12 "stay signed in" regression the Task-10 review flagged). Mirror that
    // getter here to pin the machine reads `deps.initialSession` live on every open().
    let initialSession: DeploySession | null = null;
    const deps = makeDeps();
    Object.defineProperty(deps, "initialSession", { get: () => initialSession });
    const m = createPublishMachine(deps);

    m.open();
    expect(m.state).toBe("intro-desktop"); // nothing restored yet at first open

    initialSession = SESSION; // restoreSession resolves after mount
    m.open(); // reopening must now see the session and skip the intro
    expect(m.state).toBe("name-site");
    expect(m.owner).toBe("micah");
  });
});

describe("publish machine — device flow", () => {
  it("intro → device-code (code shown + countdown) → poll success → name-site prefilled", async () => {
    const d = deferredSignIn();
    const m = createPublishMachine(makeDeps({ signIn: d.signIn }));
    m.open();
    const p = m.continueWithGitHub();
    await flush();
    expect(m.state).toBe("device-code");
    expect(m.code?.userCode).toBe("WDJB-MJHT");
    expect(m.remainingSeconds).toBe(900);
    expect(m.countdownLabel).toBe("15:00");

    d.resolve(SESSION);
    await p;
    expect(m.state).toBe("name-site");
    expect(m.owner).toBe("micah");
    expect(m.repo).toBe("voynich-folios"); // slugified library title
  });

  it("poll 'denied' → auth-cancelled, and Try again restarts a fresh device flow", async () => {
    const d = deferredSignIn();
    const m = createPublishMachine(makeDeps({ signIn: d.signIn }));
    m.open();
    const p = m.continueWithGitHub();
    await flush();
    d.reject({ kind: "denied", message: "cancelled" });
    await p;
    expect(m.state).toBe("auth-cancelled");

    // Try again must restart from scratch (the old code is dead).
    m.retryAuth();
    await flush();
    expect(m.state).toBe("device-code");
  });

  // Archie-7d9b: the OLD behavior silently re-minted a fresh code on expiry — that swaps the visible code
  // out from under an author mid-look, and since this poll runs independent of the component's lifecycle,
  // an abandoned auth attempt would loop re-minting in the background for as long as the app stayed open.
  it("poll 'expired' sets auth-expired directly — never silently re-mints a fresh code", async () => {
    let calls = 0;
    const m = createPublishMachine(makeDeps({
      signIn: async (onCode) => {
        calls++;
        onCode({ userCode: "CODE", verificationUri: "u", expiresIn: 900 });
        return Promise.reject({ kind: "expired", message: "code expired" });
      },
    }));
    m.open();
    await m.continueWithGitHub();
    expect(calls).toBe(1); // no auto-restart — one poll, one rejection, done
    expect(m.state).toBe("auth-expired");
    expect(m.code).toBeNull();
  });

  it("'device-flow-disabled' → auth-config-error (developer-facing, not a normal-user screen)", async () => {
    const m = createPublishMachine(makeDeps({
      signIn: async () => Promise.reject({ kind: "device-flow-disabled", message: "not configured" }),
    }));
    m.open();
    await m.continueWithGitHub();
    expect(m.state).toBe("auth-config-error");
  });

  it("countdown ticks down as the clock advances", async () => {
    let t = 1_000_000;
    const d = deferredSignIn();
    const m = createPublishMachine(makeDeps({ signIn: d.signIn, now: () => t }));
    m.open();
    void m.continueWithGitHub();
    await flush();
    expect(m.countdownLabel).toBe("15:00");
    t += 65_000; // 1m05s later
    m.tick();
    expect(m.remainingSeconds).toBe(835);
    expect(m.countdownLabel).toBe("13:55");
  });
});

describe("publish machine — publishing checklist + success", () => {
  it("maps DeployProgress phases to the ordered stepped checklist, then lands on success", async () => {
    const dd = deferredDeploy();
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, deploy: dd.deploy }));
    m.open();
    expect(m.state).toBe("name-site");
    const p = m.publish();
    await flush(); // let the (fake) persistSession await settle so deploy is running
    expect(m.state).toBe("publishing");

    dd.progress({ phase: "creating-repo" });
    let steps = m.steps;
    expect(steps[0]!.status).toBe("done"); // staging behind us
    expect(steps[1]!.status).toBe("active");
    expect(steps[1]!.label).toContain("Creating your site's home on GitHub");
    expect(steps[3]!.status).toBe("pending");

    dd.progress({ phase: "pushing" });
    steps = m.steps;
    expect(steps[2]!.status).toBe("active");

    dd.resolve({ url: "https://micah.github.io/voynich-folios/", commitSha: "abc123" });
    await p;
    expect(m.state).toBe("success");
    expect(m.result?.url).toBe("https://micah.github.io/voynich-folios/");
  });

  it("a deploy failure lands on error; a 401 offers Sign in again", async () => {
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      deploy: async () => Promise.reject({ kind: "gh", status: 401, message: "bad token" }),
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("error");
    expect(m.errorCopy.offerSignInAgain).toBe(true);
  });

  it('"stay signed in" persists at publish time; a keyring miss is surfaced, non-fatal', async () => {
    let saved = 0;
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, persistSession: async () => { saved++; return false; } }));
    m.open();
    await m.publish();
    expect(saved).toBe(1);
    expect(m.persistFailed).toBe(true);
    expect(m.state).toBe("success"); // persist failure never blocks the deploy
  });
});

describe("publish machine — helpers", () => {
  it("slugifyTitle produces a safe default site name", () => {
    expect(slugifyTitle("Voynich Folios")).toBe("voynich-folios");
    expect(slugifyTitle("  My Cool Exhibit!! ")).toBe("my-cool-exhibit");
    expect(slugifyTitle("###")).toBe("my-library");
  });

  it("errorCopyFor maps GitHub status codes to plain language", () => {
    expect(errorCopyFor({ kind: "gh", status: 401, message: "" }).offerSignInAgain).toBe(true);
    expect(errorCopyFor({ kind: "gh", status: 404, message: "" }).message).toContain("couldn't find");
    expect(errorCopyFor({ kind: "gh", status: 403, message: "" }).offerSignInAgain).toBe(false);
    expect(errorCopyFor({ kind: "network", message: "" }).message).toContain("internet");
  });

  it("openAdvanced and backToIntro move between the recommended path and the token form", () => {
    const m = createPublishMachine(makeDeps());
    m.open();
    m.openAdvanced();
    expect(m.state).toBe("advanced");
    m.backToIntro();
    expect(m.state).toBe("intro-desktop");
  });

  it("remembered target prefills owner/repo (return visit)", () => {
    const remembered = { target: { owner: "micah", repo: "old-site", branch: "gh-pages" } as DeployTarget, url: "https://micah.github.io/old-site/" };
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, remembered }));
    m.open();
    expect(m.repo).toBe("old-site");
  });
});

describe("publish machine — name-site (Task 11)", () => {
  it("validateSiteName rejects slashes, spaces and pasted URLs; accepts a bare name", () => {
    expect(validateSiteName("voynich-folios")).toBe("");
    expect(validateSiteName("my.cool_site-2")).toBe("");
    expect(validateSiteName("")).toBe(""); // empty isn't an error (Publish stays disabled separately)
    expect(validateSiteName("micah/voynich")).not.toBe("");
    expect(validateSiteName("has space")).not.toBe("");
    expect(validateSiteName("https://github.com/micah/x")).not.toBe("");
  });

  it("canPublish tracks the name's validity", () => {
    const m = createPublishMachine(makeDeps({ initialSession: SESSION }));
    m.open();
    expect(m.canPublish).toBe(true); // seeded voynich-folios
    m.repo = "bad name";
    expect(m.nameError).not.toBe("");
    expect(m.canPublish).toBe(false);
    m.repo = "";
    expect(m.canPublish).toBe(false);
  });

  it("live preview is project-site by default and switches to the root user-site at {login}.github.io", () => {
    const m = createPublishMachine(makeDeps({ initialSession: SESSION }));
    m.open();
    // default: project site under the login
    expect(m.sitePreview).toEqual({ url: "https://micah.github.io/voynich-folios/", isUserSite: false, userSiteName: "micah.github.io" });
    // naming it exactly {login}.github.io flips to the top-level user site served at root
    m.repo = "micah.github.io";
    expect(m.sitePreview).toEqual({ url: "https://micah.github.io/", isUserSite: true, userSiteName: "micah.github.io" });
    // an invalid name has no preview
    m.repo = "no slashes/here";
    expect(m.sitePreview).toBeNull();
  });
});

describe("publish machine — existing-repo paths (Task 11)", () => {
  it("a 'new' publish whose name is already taken routes to name-taken and does NOT deploy", async () => {
    let deployed = 0;
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      checkRepoExists: async () => true,
      deploy: async () => { deployed++; return { url: "x", commitSha: "y" }; },
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("name-taken");
    expect(deployed).toBe(0);
  });

  it("name-taken → Update the existing site deploys into that repo; → Use a new name returns to naming", async () => {
    let deployed = 0;
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      checkRepoExists: async () => true,
      deploy: async () => { deployed++; return { url: "https://micah.github.io/voynich-folios/", commitSha: "y" }; },
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("name-taken");

    m.useNewName();
    expect(m.state).toBe("name-site");
    expect(m.intent).toBe("new");

    // Back to name-taken, then commit to updating the existing repo.
    await m.publish();
    expect(m.state).toBe("name-taken");
    m.updateExisting();
    await flush();
    expect(m.intent).toBe("update");
    expect(deployed).toBe(1);
    expect(m.state).toBe("success");
  });

  it("a 'new' publish with a free name deploys without the name-taken detour", async () => {
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, checkRepoExists: async () => false }));
    m.open();
    await m.publish();
    expect(m.state).toBe("success");
  });

  it("an existence-check failure surfaces an error rather than risking an overwrite", async () => {
    let deployed = 0;
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      checkRepoExists: async () => { throw { kind: "network", message: "offline" }; },
      deploy: async () => { deployed++; return { url: "x", commitSha: "y" }; },
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("error");
    expect(deployed).toBe(0);
  });

  it("editing the name after choosing an existing repo reverts intent to 'new' (re-checked before overwrite)", () => {
    const m = createPublishMachine(makeDeps({ initialSession: SESSION }));
    m.open();
    m.chooseRepo("existing-site");
    expect(m.intent).toBe("update");
    expect(m.repo).toBe("existing-site");
    m.repo = "existing-site-renamed";
    expect(m.intent).toBe("new");
  });

  it("the picker loads the author's repos and filters them client-side", async () => {
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      listRepos: async () => ["voynich-folios", "recipes", "voynich-notes"],
    }));
    m.open();
    await m.openPicker();
    expect(m.state).toBe("repo-picker");
    expect(m.filteredRepos).toEqual(["voynich-folios", "recipes", "voynich-notes"]);
    m.repoFilter = "voyn";
    expect(m.filteredRepos).toEqual(["voynich-folios", "voynich-notes"]);
    m.chooseRepo("recipes");
    expect(m.state).toBe("name-site");
    expect(m.intent).toBe("update");
    expect(m.repo).toBe("recipes");
  });
});

describe("publish machine — return visit + fallbacks (Task 12)", () => {
  const REMEMBERED = { target: { owner: "micah", repo: "voynich-folios", branch: "gh-pages" } as DeployTarget, url: "https://micah.github.io/voynich-folios/" };

  it("a signed-in return visit (session + remembered target) opens on update-confirm, not naming", () => {
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, remembered: REMEMBERED }));
    m.open();
    expect(m.state).toBe("update-confirm");
    expect(m.intent).toBe("update"); // seeded from the remembered target
    expect(m.repo).toBe("voynich-folios");
  });

  it("[Publish update] deploys straight into the remembered repo, skipping the name-taken guard", async () => {
    let checked = 0;
    let deployedTarget: DeployTarget | null = null;
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      remembered: REMEMBERED,
      checkRepoExists: async () => { checked++; return true; }, // would trip name-taken on a `new` publish
      deploy: async (_s, target) => { deployedTarget = target; return { url: REMEMBERED.url, commitSha: "abc123" }; },
    }));
    m.open();
    expect(m.state).toBe("update-confirm");
    m.updateExisting();
    await flush();
    expect(checked).toBe(0); // the pre-flight name check is NOT run for an update
    expect(m.intent).toBe("update");
    expect(deployedTarget).toEqual({ owner: "micah", repo: "voynich-folios", branch: "gh-pages" });
    expect(m.state).toBe("success");
  });

  it("Sign out clears the session, calls the signOut seam, and returns to the intro", async () => {
    let cleared = 0;
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, remembered: REMEMBERED, signOut: async () => { cleared++; } }));
    m.open();
    expect(m.state).toBe("update-confirm");
    await m.signOut();
    expect(cleared).toBe(1);
    expect(m.session).toBeNull();
    expect(m.state).toBe("intro-desktop");
  });

  it("a deploy that couldn't auto-enable Pages lands on manual-pages, not success", async () => {
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      deploy: async () => ({ url: "https://micah.github.io/voynich-folios/", commitSha: "abc123", manualPagesNeeded: true }),
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("manual-pages");
    expect(m.pagesSettingsUrl).toBe("https://github.com/micah/voynich-folios/settings/pages");
    expect(m.result?.url).toBe("https://micah.github.io/voynich-folios/");
  });

  it("[recheck] re-invokes the Pages enable — success promotes to the live-site screen", async () => {
    let rechecks = 0;
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      deploy: async () => ({ url: "https://micah.github.io/voynich-folios/", commitSha: "abc123", manualPagesNeeded: true }),
      recheckPages: async () => { rechecks++; return true; },
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("manual-pages");
    expect(m.canRecheck).toBe(true);
    await m.recheck();
    expect(rechecks).toBe(1);
    expect(m.state).toBe("success");
    expect(m.result?.manualPagesNeeded).toBe(false); // cleared once GitHub reports it enabled
  });

  it("[recheck] that comes back still-off stays on manual-pages and says so, honestly", async () => {
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      deploy: async () => ({ url: "https://micah.github.io/voynich-folios/", commitSha: "abc123", manualPagesNeeded: true }),
      recheckPages: async () => false,
    }));
    m.open();
    await m.publish();
    await m.recheck();
    expect(m.state).toBe("manual-pages");
    expect(m.recheckSaysOff).toBe(true);
  });

  it("the recheck affordance is hidden when the seam is unwired (manual steps still stand)", async () => {
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      recheckPages: undefined,
      deploy: async () => ({ url: "https://micah.github.io/voynich-folios/", commitSha: "abc123", manualPagesNeeded: true }),
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("manual-pages");
    expect(m.canRecheck).toBe(false);
  });
});

// Archie-1921 / decision Archie-7d9b: PublishDialog + the Publish wizard merged into one scrimmed surface,
// and Esc/scrim-click mid-device-code-auth must be a clean, SESSION-RESUMABLE cancel — the machine keeps
// the pending device code (valid ~15min); reopening resumes at the same waiting state/code; an expired
// code shows a plain start-again sentence. `open()` is the merge point: it's called every time the (now
// single) surface opens, so these tests drive it directly rather than through a component mount.
describe("publish machine — session-resumable auth & progress (Archie-7d9b)", () => {
  it("isResumableState marks device-code / auth-expired / publishing / success / manual-pages / error, and nothing else", () => {
    const resumable = ["device-code", "auth-expired", "publishing", "success", "manual-pages", "error"] as const;
    const cold = ["intro-desktop", "auth-cancelled", "auth-config-error", "update-confirm", "name-site", "name-taken", "repo-picker", "advanced"] as const;
    for (const s of resumable) expect(isResumableState(s)).toBe(true);
    for (const s of cold) expect(isResumableState(s)).toBe(false);
  });

  it("a close mid-device-code (no machine transition) then reopen() resumes on the SAME code, not a fresh intro", async () => {
    const d = deferredSignIn();
    let calls = 0;
    const m = createPublishMachine(makeDeps({ signIn: (onCode) => { calls++; return d.signIn(onCode); } }));
    m.open();
    void m.continueWithGitHub();
    await flush();
    expect(m.state).toBe("device-code");
    const code = m.code?.userCode;

    // Esc/scrim-click never calls a machine transition (the view's close() only touches its own local
    // state) — simulate the surface reopening later by calling open() again, same as the view does.
    m.open();
    expect(m.state).toBe("device-code");
    expect(m.code?.userCode).toBe(code);
    // The in-flight signIn() promise is untouched — it's still the same pending poll, not restarted.
    expect(calls).toBe(1);
    expect(m.remainingSeconds).toBe(900);
  });

  it("reopening after the device code's expiry shows the plain start-again sentinel, not the live code", async () => {
    let t = 1_000_000;
    const d = deferredSignIn();
    const m = createPublishMachine(makeDeps({ signIn: d.signIn, now: () => t }));
    m.open();
    void m.continueWithGitHub();
    await flush();
    expect(m.state).toBe("device-code");

    t += 901_000; // past the 900s (~15min) expiry
    m.open(); // reopening the surface — no ticking interval runs while it was closed
    expect(m.state).toBe("auth-expired");
  });

  it("'start again' from auth-expired restarts the device flow with a fresh code and expiry", async () => {
    let t = 1_000_000;
    let calls = 0;
    const codes = ["CODE-1", "CODE-2"];
    const resolvers: Array<(s: DeploySession) => void> = [];
    const signIn: Deps["signIn"] = (onCode) =>
      new Promise<DeploySession>((res) => {
        const code = codes[calls]!;
        calls++;
        resolvers.push(res);
        onCode({ userCode: code, verificationUri: "https://github.com/login/device", expiresIn: 900 });
      });
    const m = createPublishMachine(makeDeps({ now: () => t, signIn }));
    m.open();
    void m.continueWithGitHub();
    await flush();
    expect(m.state).toBe("device-code");
    expect(m.code?.userCode).toBe("CODE-1");

    t += 901_000; // past expiry
    m.open();
    expect(m.state).toBe("auth-expired");

    m.retryAuth(); // "Start again" — the old (dead) code is dropped, a fresh device flow starts
    await flush();
    expect(calls).toBe(2);
    expect(m.state).toBe("device-code");
    expect(m.code?.userCode).toBe("CODE-2");
    expect(m.remainingSeconds).toBe(900); // fresh expiry off the CURRENT clock, not the dead one

    resolvers[1]!(SESSION); // the fresh poll succeeds
    await flush();
    expect(m.state).toBe("name-site");
  });

  it("a close mid-publish never stops the deploy — reopen() reflects live progress, then the finished result", async () => {
    const dd = deferredDeploy();
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, deploy: dd.deploy }));
    m.open();
    void m.publish();
    await flush();
    expect(m.state).toBe("publishing");

    dd.progress({ phase: "pushing" });
    // Reopen mid-flight: the checklist must show the SAME live progress, not reset to the first step.
    m.open();
    expect(m.state).toBe("publishing");
    expect(m.steps[2]!.status).toBe("active");

    // The publish completes while the surface is (hypothetically) still closed — nothing in the machine
    // depends on the component being mounted to finish the deploy.
    dd.resolve({ url: "https://micah.github.io/voynich-folios/", commitSha: "deadbeef" });
    await flush();
    expect(m.state).toBe("success");

    // Reopening again must show the finished result, not silently drop it (requirement 3).
    m.open();
    expect(m.state).toBe("success");
    expect(m.result?.url).toBe("https://micah.github.io/voynich-folios/");
  });

  it("a publish that fails while closed is reflected as 'error' on reopen, not lost", async () => {
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      deploy: async () => Promise.reject({ kind: "network", message: "offline" }),
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("error");
    m.open(); // reopen — the error must still be there to show
    expect(m.state).toBe("error");
    expect(m.errorCopy.message).toContain("internet");
  });

  it("dismissResult acknowledges a finished attempt: the NEXT open computes a fresh entry screen instead of re-showing it", async () => {
    const REMEMBERED = { target: { owner: "micah", repo: "voynich-folios", branch: "gh-pages" } as DeployTarget, url: "https://micah.github.io/voynich-folios/" };
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, remembered: REMEMBERED, deploy: async () => ({ url: REMEMBERED.url, commitSha: "abc123" }) }));
    m.open();
    m.updateExisting();
    await flush();
    expect(m.state).toBe("success");

    // "Done" (the merged component's finishWizard) calls dismissResult, THEN the view calls close().
    m.dismissResult();
    expect(m.result).toBeNull();

    // The next open (a genuine return visit) now recomputes normally — update-confirm, per the remembered
    // target — rather than showing the stale success screen forever.
    m.open();
    expect(m.state).toBe("update-confirm");
  });

  it("manual-pages 'I'll do it later' (a plain close, no dismissResult) stays resumable on reopen", async () => {
    const m = createPublishMachine(makeDeps({
      initialSession: SESSION,
      deploy: async () => ({ url: "https://micah.github.io/voynich-folios/", commitSha: "abc123", manualPagesNeeded: true }),
    }));
    m.open();
    await m.publish();
    expect(m.state).toBe("manual-pages");

    // No dismissResult call here — just a reopen, mirroring the "I'll do it later" ghost close().
    m.open();
    expect(m.state).toBe("manual-pages");
    expect(m.result?.url).toBe("https://micah.github.io/voynich-folios/");
  });
});

// Archie-2139: every browser-open goes through ONE seam (openExternal) and fails VISIBLY. The old
// behavior swallowed an opener rejection with `.catch(() => {})` — on desktop, where the opener
// capability scoped URLs to exactly the device-login page, that made "Open my site" (a *.github.io
// URL) a silently dead button. The machine now surfaces the rejection as the non-fatal
// `openUrlFailed` status (the persistFailed family), and the token never rides on any opened URL.
describe("publish machine — external opens fail visibly, never silently (Archie-2139)", () => {
  it("openSite routes the live URL through the opener seam — token-free, and success leaves no failure note", async () => {
    const opened: string[] = [];
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, openUrl: async (u) => { opened.push(u); } }));
    m.open();
    await m.publish();
    expect(m.state).toBe("success");
    await m.openSite();
    expect(opened).toEqual(["https://micah.github.io/voynich-folios/"]); // exact match, so the token never rides on the URL (Q-12)
    expect(m.openUrlFailed).toBe(false);
  });

  it("an opener rejection surfaces as openUrlFailed and does NOT leave the success screen (non-fatal)", async () => {
    const m = createPublishMachine(makeDeps({ initialSession: SESSION, openUrl: async () => { throw new Error("url not allowed by scope"); } }));
    m.open();
    await m.publish();
    await m.openSite();
    expect(m.openUrlFailed).toBe(true);
    expect(m.state).toBe("success"); // the site IS live; the link stays on screen to copy
  });

  it("openExternal (the secondary anchors: commit / Pages settings / docs) shares the seam — a later success clears the note", async () => {
    const opened: string[] = [];
    let refuse = false;
    const m = createPublishMachine(makeDeps({ openUrl: async (u) => { if (refuse) throw new Error("refused"); opened.push(u); } }));
    m.open();
    await m.openExternal("https://github.com/micah/voynich-folios/settings/pages");
    expect(opened).toEqual(["https://github.com/micah/voynich-folios/settings/pages"]);
    expect(m.openUrlFailed).toBe(false);
    refuse = true;
    await m.openExternal("https://docs.github.com/en/pages/…custom-domains");
    expect(m.openUrlFailed).toBe(true);
    refuse = false;
    await m.openExternal("https://github.com/micah/voynich-folios/commit/abc123");
    expect(m.openUrlFailed).toBe(false); // each attempt re-arms — a stale note never outlives a working open
  });

  it("the hostname allowlist refuses what the capability glob cannot — lookalike hosts never reach the opener", async () => {
    const opened: string[] = [];
    const m = createPublishMachine(makeDeps({ openUrl: async (u) => { opened.push(u); } }));
    m.open();
    // glob's `*` crosses `/` under the opener plugin's default match options, so the capability's
    // https://*.github.io/** entry MATCHES this evil.com URL — the machine's allowlist is the wall
    // that actually pins the hostname (a remote response like commit html_url or the device-flow
    // verificationUri reaches openExternal verbatim, so it cannot be trusted by construction).
    await m.openExternal("https://evil.com/x.github.io/y");
    expect(opened).toEqual([]); // refused BEFORE the opener — deps.openUrl never invoked
    expect(m.openUrlFailed).toBe(true); // and refused honestly, with the same visible note
    await m.openExternal("http://github.com/login/device"); // https only
    await m.openExternal("https://evil.github.io.evil.com/"); // suffix lookalike host
    await m.openExternal("https://sub.domain.github.io/x/"); // Pages hosts are exactly ONE label
    await m.openExternal("not a url at all");
    expect(opened).toEqual([]);
    // ...while every host the app legitimately opens still goes through:
    await m.openExternal("https://micah.github.io/voynich-folios/");
    expect(m.openUrlFailed).toBe(false);
    await m.openExternal("https://github.com/login/device");
    await m.openExternal("https://docs.github.com/en/pages");
    expect(opened).toEqual([
      "https://micah.github.io/voynich-folios/",
      "https://github.com/login/device",
      "https://docs.github.com/en/pages",
    ]);
  });

  it("openDevicePage failure surfaces too (was a silent .catch), and a reopen clears the stale note", async () => {
    const d = deferredSignIn();
    const m = createPublishMachine(makeDeps({ signIn: d.signIn, openUrl: async () => { throw new Error("no opener"); } }));
    m.open();
    void m.continueWithGitHub();
    await flush();
    expect(m.state).toBe("device-code");
    await m.openDevicePage();
    expect(m.openUrlFailed).toBe(true);
    m.open(); // close + reopen — the note is click-scoped feedback, not persistent state
    expect(m.openUrlFailed).toBe(false);
    expect(m.state).toBe("device-code"); // resumability untouched
  });
});

// The ADVANCED (token) form — the pre-Task-10 flow, folded into the machine (Slice B). The form's
// fields, phase, validation, progress copy, and the token-secret lifecycle (dropped on success/error/
// close) are machine state now; Publish.svelte only renders them. The old `/[/\s]/` validator drifted
// from name-site's — this suite pins the collapse onto validateSiteName and the drop-on-close/error
// lifecycle.
describe("publish machine — advanced token form", () => {
  it("one address names the owner and the repository, and what is not an address is refused with an example", () => {
    const m = createPublishMachine(makeDeps());
    for (const address of ["https://github.com/micah/voynich-folios", "micah/voynich-folios", " github.com/micah/voynich-folios.git "]) {
      m.advAddress = address;
      expect([m.advOwner, m.advRepo, m.advAddressError]).toEqual(["micah", "voynich-folios", ""]);
      expect(m.advSiteUrl).toBe("https://micah.github.io/voynich-folios/");
    }
    for (const wrong of ["voynich-folios", "has space", "https://github.com/micah", "https://example.org/a/b/c"]) {
      m.advAddress = wrong;
      expect(m.advAddressError).toContain("https://github.com/your-name/my-library");
      expect([m.advSiteUrl, m.advCanPublish]).toEqual(["", false]);
    }
    m.advAddress = "";
    expect(m.advAddressError).toBe(""); // empty is not an error: the button says what is missing
  });

  it("advCanPublish gates on names + token + validity + not-publishing + the preflight block", async () => {
    const m = createPublishMachine(makeDeps());
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advToken = "github_pat_secret";
    expect(m.advCanPublish).toBe(true);
    m.advToken = "";
    expect(m.advCanPublish).toBe(false);
    m.advToken = "github_pat_secret";
    m.advAddress = "voynich-folios";
    expect(m.advCanPublish).toBe(false);
    m.advAddress = "";
    expect(m.advCanPublish).toBe(false);
    // A publish in flight closes the gate: this is the form's double-submit guard.
    const d = deferredAdvancedPublish();
    const inFlight = createPublishMachine(makeDeps({ onpublish: d.onpublish }));
    inFlight.advAddress = "https://github.com/micah/voynich-folios";
    inFlight.advToken = "github_pat_secret";
    expect(inFlight.advCanPublish).toBe(true);
    void inFlight.publishAdvanced();
    expect(inFlight.advCanPublish).toBe(false);
    d.resolve({ commitUrl: "c", pagesUrl: "p", pagesEnabled: true });
    await flush();
    // A `block` preflight finding refuses the token form too (render-core's blocksPublish, wired in).
    const blocked = createPublishMachine(makeDeps({ publishBlocked: () => true }));
    blocked.advAddress = "https://github.com/micah/voynich-folios";
    blocked.advToken = "github_pat_secret";
    expect(blocked.advCanPublish).toBe(false);
  });

  it("publishAdvanced: success sets the result fields, drops the token, and lands on done", async () => {
    const d = deferredAdvancedPublish();
    const m = createPublishMachine(makeDeps({ onpublish: d.onpublish }));
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advBranch = "main";
    m.advToken = "github_pat_secret";
    expect(m.advBranch).toBe("main");
    expect(m.advToken).toBe("github_pat_secret");
    void m.publishAdvanced();
    expect(m.advPhase).toBe("publishing");
    d.progress({ phase: "uploading", done: 3, total: 10, unchanged: 2 });
    expect(m.advToken, "the form kept the token while the publish runs").toBe("");
    d.resolve({
      commitUrl: "https://github.com/micah/voynich-folios/commit/abc123",
      pagesUrl: "https://micah.github.io/voynich-folios/",
      pagesEnabled: true,
    });
    await flush();
    expect(m.advPhase).toBe("done");
    expect(m.advCommitUrl).toBe("https://github.com/micah/voynich-folios/commit/abc123");
    expect(m.advPagesUrl).toBe("https://micah.github.io/voynich-folios/");
    expect(d.target()).toEqual({ owner: "micah", repo: "voynich-folios", branch: "main", token: "github_pat_secret" });
    expect(d.opts()).toEqual({ includeOriginals: false });
  });

  it.each([[true, false, true], [false, true, true], [false, false, false]])("GitHub says on: %s, the address answers: %s, so the site is on: %s", async (enabled, answers, on) => {
    const d = deferredAdvancedPublish(), said: unknown[] = [];
    const m = createPublishMachine(makeDeps({ onpublish: d.onpublish, siteAnswers: async () => answers, onsite: (...what) => said.push(what) }));
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advToken = "github_pat_secret";
    const done = m.publishAdvanced();
    d.resolve({ commitUrl: "c", pagesUrl: "https://micah.github.io/voynich-folios/", pagesEnabled: enabled });
    await done;
    expect(said).toEqual([[expect.any(String), "https://micah.github.io/voynich-folios/", on]]);
  });

  it("publishAdvanced defaults an empty branch to gh-pages", async () => {
    const d = deferredAdvancedPublish();
    const m = createPublishMachine(makeDeps({ onpublish: d.onpublish }));
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advBranch = "  ";
    m.advToken = "github_pat_secret";
    void m.publishAdvanced();
    d.resolve({ commitUrl: "c", pagesUrl: "p", pagesEnabled: true });
    await flush();
    expect(d.target().branch).toBe("gh-pages");
  });

  it("publishAdvanced: an Error rejection surfaces its message and drops the token", async () => {
    const d = deferredAdvancedPublish();
    const m = createPublishMachine(makeDeps({ onpublish: d.onpublish }));
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advToken = "github_pat_secret";
    void m.publishAdvanced();
    d.reject(new Error("Repository not found"));
    await flush();
    expect(m.advPhase).toBe("error");
    expect(m.advErrorMsg).toBe("Repository not found");
    expect(m.advToken).toBe(""); // never retained across an error either
  });

  it("publishAdvanced falls back to plain copy for a non-Error rejection", async () => {
    const d = deferredAdvancedPublish();
    const m = createPublishMachine(makeDeps({ onpublish: d.onpublish }));
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advToken = "github_pat_secret";
    void m.publishAdvanced();
    d.reject({ status: 404 });
    await flush();
    expect(m.advPhase).toBe("error");
    expect(m.advErrorMsg).toBe("Couldn't publish. Check the repository name and that your token has Contents and Pages write access.");
    expect(m.advToken).toBe("");
  });

  it("publishAdvanced is a no-op when the onpublish seam is unwired", async () => {
    const m = createPublishMachine(makeDeps()); // no onpublish
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advToken = "github_pat_secret";
    await m.publishAdvanced();
    expect(m.advPhase).toBe("idle");
  });

  it("advSteps says what is being done and how far it is", async () => {
    const d = deferredAdvancedPublish();
    const deps = makeDeps({ onpublish: d.onpublish, building: { done: 3, total: 380 } });
    const m = createPublishMachine(deps);
    const now = () => { const i = m.advSteps.findIndex((x) => x.status === "active"), { label, count } = m.advSteps[i]!; return [i, label, count]; };
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advToken = "github_pat_secret";
    void m.publishAdvanced();
    expect(now()).toEqual([0, "Getting your library ready", { done: 3, total: 380, of: "items" }]);
    deps.building = null;
    expect(now()).toEqual([0, "Getting your library ready", undefined]);
    d.progress({ phase: "comparing" });
    expect(now()).toEqual([1, "Checking what is on GitHub already", undefined]);
    d.progress({ phase: "uploading", done: 3, total: 10, unchanged: 0 });
    expect(now()).toEqual([2, "Uploading the files", { done: 3, total: 10, of: "files" }]);
    d.progress({ phase: "uploading", done: 3, total: 10, unchanged: 4129 });
    expect(m.advSteps[2]!.count!.note).toBe("4,129 are there already");
    d.progress({ phase: "committing" });
    expect(now()).toEqual([3, "Adding them to the branch", undefined]);
    d.progress({ phase: "enabling-pages" });
    expect(now()).toEqual([4, "Turning on GitHub Pages", undefined]);
    d.resolve({ commitUrl: "c", pagesUrl: "p", pagesEnabled: true });
    await flush();
  });

  it("advWhyNot gives the reason that the button is off, and a blocker comes before the rest", () => {
    let blocked = false;
    const deps = makeDeps({ checking: true, publishBlocked: () => blocked });
    const m = createPublishMachine(deps);
    expect(m.advWhyNot).toMatch(/address of the repository/);
    m.advAddress = "https://github.com/micah/voynich-folios";
    expect(m.advWhyNot).toMatch(/access token/);
    m.advToken = "github_pat_secret";
    expect(m.advWhyNot).toMatch(/Checking the size/);
    deps.checking = false;
    expect([m.advWhyNot, m.advCanPublish]).toEqual(["", true]);
    blocked = true;
    m.advToken = "";
    expect(m.advWhyNot).toMatch(/Publishing is off/);
  });

  it("a publish goes on when the box is closed, and the next visit shows it, then how it ended", async () => {
    const d = deferredAdvancedPublish();
    const library = { id: "lib1", title: "Voynich Folios" };
    const m = createPublishMachine(makeDeps({ isTauriEnv: false, library, onpublish: d.onpublish }));
    m.open();
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advToken = "github_pat_secret";
    void m.publishAdvanced();
    m.resetAdvanced(); // the surface's close() path
    expect([m.resumable, m.advPhase]).toEqual([true, "publishing"]);
    d.resolve({ commitUrl: "c", pagesUrl: "p", pagesEnabled: true });
    await flush();
    m.open();
    expect([m.resumable, m.advPhase]).toEqual([true, "done"]);
    library.id = "lib2"; // another library was opened: the result is not of this one
    m.open();
    expect([m.resumable, m.advPhase, m.advRepo]).toEqual([false, "idle", ""]);
  });

  it("resetAdvanced (what every close calls) drops the secret + phase and hides the result screen; fields persist", async () => {
    const d = deferredAdvancedPublish();
    const m = createPublishMachine(makeDeps({ onpublish: d.onpublish }));
    m.advAddress = "https://github.com/micah/voynich-folios";
    m.advToken = "github_pat_secret";
    void m.publishAdvanced();
    d.resolve({ commitUrl: "c", pagesUrl: "p", pagesEnabled: false });
    await flush();
    expect(m.advPhase).toBe("done"); // the result screen is showing
    m.resetAdvanced(); // the surface's close path
    expect(m.advPhase).toBe("idle"); // the result must not re-appear on a later visit
    expect(m.advToken).toBe("");
    expect(m.advOwner).toBe("micah"); // form fields persist, matching the pre-fold close()
    expect(m.advRepo).toBe("voynich-folios");
  });
});

describe("publish machine — what the next publish takes away", () => {
  const OLD = [{ name: "README.md", folder: false }];
  const REMEMBERED = { target: { owner: "micah", repo: "voynich-folios", branch: "gh-pages" } as DeployTarget, url: "https://micah.github.io/voynich-folios/" };

  it("asks once the address and the token are there, and names the answer", async () => {
    const asked: unknown[] = [];
    const m = createPublishMachine(makeDeps({ isTauriEnv: false, whatGoes: async (t) => { asked.push(t); return OLD; } }));
    m.open();
    m.advAddress = "micah/voynich-folios";
    await m.lookAtPlace();
    expect([m.place, asked.length, m.going]).toEqual(["", 0, null]);
    m.advToken = "github_pat_secret";
    await m.lookAtPlace();
    expect(asked).toEqual([{ owner: "micah", repo: "voynich-folios", branch: "gh-pages", token: "github_pat_secret" }]);
    expect(m.going).toEqual(OLD);
    expect(m.place).not.toContain("secret");
  });

  it("says nothing it does not know: a failure and a late answer about another place leave it unknown", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let answer!: (v: typeof OLD) => void;
    const deps = makeDeps({ isTauriEnv: false, whatGoes: () => new Promise((resolve) => { answer = resolve; }) });
    const m = createPublishMachine(deps);
    m.open();
    m.advAddress = "micah/voynich-folios";
    m.advToken = "github_pat_secret";
    const first = m.lookAtPlace();
    m.advAddress = "micah/another";
    m.forgetPlace();
    answer(OLD);
    await first;
    expect(m.going).toBeNull();
    deps.whatGoes = async () => { throw new Error("offline"); };
    await m.lookAtPlace();
    expect([m.going, m.advCanPublish]).toEqual([null, true]); // it does not hold up the publish
  });

  it("asks on the desktop about a site that is there, and not about a new one", async () => {
    let asked = 0;
    const whatGoes = async () => { asked++; return OLD; };
    const fresh = createPublishMachine(makeDeps({ initialSession: SESSION, whatGoes }));
    fresh.open();
    await fresh.lookAtPlace();
    expect([fresh.state, asked]).toEqual(["name-site", 0]);
    const again = createPublishMachine(makeDeps({ initialSession: SESSION, remembered: REMEMBERED, whatGoes }));
    again.open();
    await again.lookAtPlace();
    expect([again.going, asked]).toEqual([OLD, 1]);
  });
});
