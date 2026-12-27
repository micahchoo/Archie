import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { MemoryFilesystem } from "@render/core";
import { stubLocalStorage } from "../stub-local-storage.js";
import type { DeploySession, DeployTarget, DeployProgress } from "./types.js";

// deployToPages orchestration (plan Task 8). The unit under test stitches four platform seams —
// the injected site projection, the GitHub REST calls (ensureRepo / enablePagesFor via `fetch`), the
// Tauri temp-dir staging (@tauri-apps/api/path + plugin-fs), and the single-pack push (`invoke`).
// All four are mocked here: no network, no Tauri, no disk. What we pin is the ORCHESTRATION —
// phase order, the exists/manual-pages branches, temp cleanup on both exits, and the token never
// reaching the remembered-target store.

// --- Tauri seam mocks -------------------------------------------------------------------------------
// isTauri() → true so the desktop guard passes (the node test env has no __TAURI_INTERNALS__).
vi.mock("../tauri-fs.js", () => ({ isTauri: () => true }));

const invoke = vi.fn((_cmd: string, _args?: unknown): Promise<unknown> => Promise.resolve({ commitSha: "deadbeef" }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: (c: string, a: unknown) => invoke(c, a) }));

type Entry = { name: string; isDirectory: boolean; isFile: boolean; isSymlink: boolean };
const mkdir = vi.fn(async (_p: string, _o?: unknown) => {});
const readDir = vi.fn(async (_p: string): Promise<Entry[]> => []);
const writeTextFile = vi.fn(async (_p: string, _d: string) => {});
const writeFile = vi.fn(async (_p: string, _d: Uint8Array) => {});
const remove = vi.fn(async (_p: string, _o?: unknown) => {});
vi.mock("@tauri-apps/plugin-fs", () => ({
  mkdir: (p: string, o?: unknown) => mkdir(p, o),
  readDir: (p: string) => readDir(p),
  writeTextFile: (p: string, d: string) => writeTextFile(p, d),
  writeFile: (p: string, d: Uint8Array) => writeFile(p, d),
  remove: (p: string, o?: unknown) => remove(p, o),
}));

const join = vi.fn(async (...parts: string[]) => parts.join("/"));
vi.mock("@tauri-apps/api/path", () => ({
  tempDir: async () => "/tmp",
  appDataDir: async () => "/appdata",
  join: (...parts: string[]) => join(...parts),
  sep: () => "/",
}));

// The session half reads the build's OAuth client id from archie.config.json at module eval. Mock it
// with a non-empty id so `deviceFlowAvailable` is true for the sign-in tests; the empty-id (fork-safe)
// case re-imports under a doMock at the bottom.
vi.mock("../../../../archie.config.json", () => ({ default: { githubOAuthClientId: "Iv1.testclientid", deployToPages: true } }));

/** Route the shared `invoke` mock per command name (session tests speak to several Rust commands). */
function routeInvoke(handlers: Record<string, (args: Record<string, unknown>) => unknown>) {
  invoke.mockImplementation(async (cmd: string, args: unknown) => {
    const h = handlers[cmd];
    if (!h) throw new Error(`unrouted invoke ${cmd}`);
    return h((args ?? {}) as Record<string, unknown>);
  });
}

// --- fetch mock (ensureRepo + enablePagesFor) -------------------------------------------------------
type Route = { method?: string; match: string; status: number; json?: unknown };
function stubFetch(routes: Route[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      const method = init?.method ?? "GET";
      const r = routes.find((x) => u.includes(x.match) && (x.method ?? "GET") === method);
      if (!r) throw new Error(`unrouted fetch ${method} ${u}`);
      return { ok: r.status >= 200 && r.status < 300, status: r.status, json: async () => r.json ?? {} } as Response;
    }),
  );
}
// The REST steps of a fully-successful deploy: repo created (201), Pages absent (404) then created (201).
const repoCreated: Route = { method: "POST", match: "/user/repos", status: 201, json: { id: 1 } };
const pagesFresh: Route[] = [
  { method: "GET", match: "/pages", status: 404 },
  { method: "POST", match: "/pages", status: 201 },
];

// --- localStorage stub (node env has none) ----------------------------------------------------------
// Re-applied in beforeEach: afterEach's vi.unstubAllGlobals() (which also resets the fetch stub) would
// otherwise wipe it for every test after the first.
const store = new Map<string, string>();

// --- fixtures ---------------------------------------------------------------------------------------
const session: DeploySession = { login: "alice", token: "gho_secret_xyz" };
const target: DeployTarget = { owner: "alice", repo: "my-exhibit", branch: "gh-pages" };

/** A projected site holding exactly these files; `/` in a key makes directories. */
async function siteOf(files: Record<string, string | Uint8Array<ArrayBuffer>>): Promise<MemoryFilesystem> {
  const fs = new MemoryFilesystem();
  for (const [path, content] of Object.entries(files)) {
    const segments = path.split("/");
    const name = segments.pop()!;
    let dir = await fs.root();
    for (const segment of segments) dir = await dir.getDirectory(segment, { create: true });
    const w = await (await dir.getFile(name, { create: true })).writable();
    await w.write(typeof content === "string" ? content : content.buffer);
    await w.close();
  }
  return fs;
}

/** A minimal projected site: one text page + one binary asset. */
const sampleSite = () => siteOf({ "collection.json": '{"type":"Collection"}', "a/pic.png": new Uint8Array([0, 1, 254, 255]) });

/** Three leaf directories, two of them nested, with enough files to fill the write pool. */
const tiledSite = () => {
  const files: Record<string, string> = { "index.html": "<h1>hi</h1>" };
  for (const dir of ["one/tiles/0", "one/tiles/1", "two"]) for (let i = 0; i < 8; i++) files[`${dir}/${i}.jpg`] = `${dir}${i}`;
  return siteOf(files);
};

const STAGED_PATH = /^\/appdata\/deploy-staging\/archie-deploy-\d+-[a-z0-9]+$/;

async function makeFlows(overrides: { projectSite?: () => Promise<MemoryFilesystem> } = {}) {
  const { createDeployFlows } = await import("./deploy-flows.svelte.js");
  return createDeployFlows({
    library: { id: "lib-1" },
    projectSite: overrides.projectSite ?? sampleSite,
  });
}

beforeEach(() => {
  store.clear();
  stubLocalStorage(store);
  invoke.mockClear();
  mkdir.mockReset().mockResolvedValue(undefined);
  writeTextFile.mockClear();
  writeFile.mockReset().mockResolvedValue(undefined);
  remove.mockClear();
  join.mockClear();
  readDir.mockReset().mockResolvedValue([]);
  invoke.mockResolvedValue({ commitSha: "deadbeef" });
});
afterEach(() => vi.unstubAllGlobals());

describe("deployToPages — orchestration", () => {
  it("emits progress phases in order: staging → creating-repo → pushing → enabling-pages", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    const flows = await makeFlows();
    const phases: DeployProgress["phase"][] = [];
    const result = await flows.deployToPages(session, target, (p) => phases.push(p.phase));
    expect(phases).toEqual(["staging", "creating-repo", "pushing", "enabling-pages"]);
    expect(result).toEqual({ url: "https://alice.github.io/my-exhibit/", commitSha: "deadbeef" });
  });

  it("stages the projected tree to a fresh staging dir under the app-data dir, then pushes it via gh_push_tree", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    const flows = await makeFlows();
    await flows.deployToPages(session, target, () => {});
    // Every file goes through writeFile: the desktop capability does not grant write_text_file.
    expect(writeTextFile).not.toHaveBeenCalled();
    expect(writeFile).toHaveBeenCalledWith(expect.stringContaining("/collection.json"), new TextEncoder().encode('{"type":"Collection"}'));
    expect(writeFile).toHaveBeenCalledWith(expect.stringContaining("/a/pic.png"), new Uint8Array([0, 1, 254, 255]));
    // the push targets the staged dir with the contract args (incl. the token as a push credential only).
    const [cmd, args] = invoke.mock.calls[0]!;
    expect(cmd).toBe("gh_push_tree");
    expect(args).toMatchObject({ owner: "alice", repo: "my-exhibit", branch: "gh-pages", token: "gho_secret_xyz" });
    expect((args as { dir: string }).dir).toMatch(STAGED_PATH);
  });

  it("treats an already-existing repo (422) as fine and proceeds", async () => {
    stubFetch([{ method: "POST", match: "/user/repos", status: 422, json: { message: "name already exists on this account" } }, ...pagesFresh]);
    const flows = await makeFlows();
    const result = await flows.deployToPages(session, target, () => {});
    expect(invoke).toHaveBeenCalledOnce();
    expect(result.commitSha).toBe("deadbeef");
  });

  it("sets manualPagesNeeded when Pages could not be enabled (never throws for that)", async () => {
    // Pages already serves a DIFFERENT branch (main) → enablePagesFor returns false, commit still landed.
    stubFetch([repoCreated, { method: "GET", match: "/pages", status: 200, json: { source: { branch: "main" } } }]);
    const flows = await makeFlows();
    const result = await flows.deployToPages(session, target, () => {});
    expect(result).toEqual({ url: "https://alice.github.io/my-exhibit/", commitSha: "deadbeef", manualPagesNeeded: true });
  });

  it.each(["lookup", "creation"])("a Pages %s transport failure retains the successful push and destination", async (phase) => {
    const fetcher = vi.fn().mockResolvedValueOnce({ status: 201, ok: true, json: async () => ({}) });
    if (phase === "creation") fetcher.mockResolvedValueOnce({ status: 404, ok: false });
    fetcher.mockRejectedValue(new TypeError("network unavailable"));
    vi.stubGlobal("fetch", fetcher);
    const flows = await makeFlows();
    const result = await flows.deployToPages(session, target, () => {});
    expect(result).toEqual({ url: "https://alice.github.io/my-exhibit/", commitSha: "deadbeef", manualPagesNeeded: true });
    expect(invoke).toHaveBeenCalledOnce();
    const { rememberedTarget } = await import("./remembered.js");
    expect(rememberedTarget("lib-1")).toMatchObject({ target, url: "https://alice.github.io/my-exhibit/" });
  });

  it("cleans up the staging dir on success", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    const flows = await makeFlows();
    await flows.deployToPages(session, target, () => {});
    expect(remove).toHaveBeenCalledWith(expect.stringMatching(STAGED_PATH), { recursive: true });
  });

  it("cleans up the staging dir on failure (push rejects)", async () => {
    stubFetch([repoCreated]);
    invoke.mockRejectedValueOnce({ kind: "push", message: "GitHub rejected the upload." });
    const flows = await makeFlows();
    await expect(flows.deployToPages(session, target, () => {})).rejects.toMatchObject({ kind: "push" });
    expect(remove).toHaveBeenCalledWith(expect.stringMatching(STAGED_PATH), { recursive: true });
  });

  it("wraps a GitHub REST failure (repo creation 500) into a typed 'gh' DeployError", async () => {
    stubFetch([{ method: "POST", match: "/user/repos", status: 500, json: { message: "boom" } }]);
    const flows = await makeFlows();
    await expect(flows.deployToPages(session, target, () => {})).rejects.toMatchObject({ kind: "gh", status: 500 });
    expect(invoke).not.toHaveBeenCalled();
  });

  it("remembers the target + url per library but never the token or session", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    const flows = await makeFlows();
    await flows.deployToPages(session, target, () => {});
    const raw = store.get("archie:deploy:lib-1")!;
    expect(JSON.parse(raw)).toMatchObject({ target, url: "https://alice.github.io/my-exhibit/" });
    // The stored KEY SET is the "never the token or session" guarantee — assert it exactly, so a
    // future field has to be added here deliberately. `publishedAt` joined it for Q-15's publish
    // sheet ("last published <when>"); it is a number, not a credential.
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual(["publishedAt", "target", "url"]);
    expect(raw).not.toContain("gho_secret_xyz");
    expect(raw).not.toContain("token");
  });
});

describe("deployToPages — staging", () => {
  const publish = async (projectSite: () => Promise<MemoryFilesystem>) => (await makeFlows({ projectSite })).deployToPages(session, target, () => {});

  it("makes each directory once and does not join a path per file", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    await publish(tiledSite);
    const root = mkdir.mock.calls[0]![0];
    expect(root).toMatch(STAGED_PATH);
    expect(mkdir.mock.calls.map(([p]) => p).sort()).toEqual([root, `${root}/one/tiles/0`, `${root}/one/tiles/1`, `${root}/two`]);
    expect(writeFile).toHaveBeenCalledTimes(25);
    expect(join.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it("writes several files at once, and never more than six", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    let live = 0;
    let peak = 0;
    writeFile.mockImplementation(async () => {
      peak = Math.max(peak, ++live);
      await new Promise((r) => setTimeout(r, 1));
      live--;
    });
    await publish(tiledSite);
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(6);
  });

  it("removes the staging dir after a failed write, once no write is still running", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    const events: string[] = [];
    let release!: () => void;
    const slow = new Promise<void>((r) => (release = r));
    writeFile.mockImplementation(async (p) => {
      if (p.endsWith("/one/tiles/0/1.jpg")) {
        setTimeout(release, 5);
        throw new Error("disk full");
      }
      await slow;
      events.push("landed");
    });
    remove.mockImplementationOnce(async () => void events.push("removed"));
    await expect(publish(tiledSite)).rejects.toMatchObject({ kind: "push", message: "disk full" });
    await new Promise((r) => setTimeout(r, 20));
    expect(remove).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(STAGED_PATH), { recursive: true });
    expect(events.at(-1)).toBe("removed");
    expect(writeFile.mock.calls.length).toBeLessThanOrEqual(6); // the rest of the site was never started
    expect(invoke).not.toHaveBeenCalled();
  });

  it("removes a staging dir whose directories were only partly made", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    mkdir.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("no space"));
    await expect(publish(tiledSite)).rejects.toMatchObject({ kind: "push", message: "no space" });
    expect(remove).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(STAGED_PATH), { recursive: true });
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("stages exact bytes for a byte-order mark and for an extension it does not know", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    const font = new Uint8Array([0xff, 0xfe, 0x80, 0x00]);
    await publish(() => siteOf({ "bom.json": "\uFEFF{}", "font.woff2": font }));
    const written = (name: string) => writeFile.mock.calls.find(([p]) => p.endsWith(name))?.[1];
    expect(written("/bom.json")).toEqual(new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]));
    expect(written("/font.woff2")).toEqual(font);
  });

  it("refuses a file GitHub would reject before it touches the disk", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    const big = new Uint8Array(101 * 1024 * 1024);
    await expect(publish(() => siteOf({ "a.json": "{}", "x/film.mp4": big }))).rejects.toMatchObject({
      kind: "gh",
      message: expect.stringMatching(/“film\.mp4” is 101 MB\. GitHub doesn't accept files over 100 MB/),
    });
    for (const call of [mkdir, writeFile, writeTextFile, readDir, remove]) expect(call).not.toHaveBeenCalled();
  });

  it("refuses a name that would climb out of the staging dir", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    await expect(publish(() => siteOf({ "../evil.json": "{}" }))).rejects.toMatchObject({ kind: "push" });
    expect(writeFile).not.toHaveBeenCalled();
    expect(writeTextFile).not.toHaveBeenCalled();
  });
});

describe("deployToPages — leftovers from a publish that never finished", () => {
  const HOUR = 60 * 60_000;
  const dir = (name: string, over: Partial<Entry> = {}): Entry => ({ name, isDirectory: true, isFile: false, isSymlink: false, ...over });
  const stagedAgo = (ms: number) => `archie-deploy-${Date.now() - ms}-abc123`;
  /** What each directory holds; anything else is missing, as on a first publish. */
  const disk = (tree: Record<string, Entry[]>) =>
    readDir.mockImplementation(async (p) => tree[p] ?? Promise.reject(new Error(`no such directory ${p}`)));
  const removed = () => remove.mock.calls.map(([p]) => p);

  it("removes only its own old folders", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    const old = stagedAgo(2 * HOUR);
    disk({
      "/appdata": [dir("deploy-staging"), dir("library"), dir(stagedAgo(3 * HOUR))],
      "/appdata/deploy-staging": [
        dir(old),
        dir(stagedAgo(1000)), // another window may still be pushing it
        dir(stagedAgo(4 * HOUR), { isDirectory: false, isSymlink: true }),
        dir(stagedAgo(5 * HOUR), { isDirectory: false, isFile: true }),
        dir(`${old}-notes`),
        dir("my-backup"),
      ],
    });
    await (await makeFlows()).deployToPages(session, target, () => {});
    expect(removed()).toEqual([`/appdata/deploy-staging/${old}`, expect.stringMatching(STAGED_PATH)]);
  });

  it("does not look inside a staging folder that is a link to somewhere else", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    disk({
      "/appdata": [dir("deploy-staging", { isDirectory: false, isSymlink: true })],
      "/appdata/deploy-staging": [dir(stagedAgo(2 * HOUR))],
    });
    await (await makeFlows()).deployToPages(session, target, () => {});
    expect(readDir.mock.calls).toEqual([["/appdata"]]);
    expect(remove).toHaveBeenCalledOnce();
  });

  it("publishes when a leftover cannot be removed", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    disk({ "/appdata": [dir("deploy-staging")], "/appdata/deploy-staging": [dir(stagedAgo(2 * HOUR))] });
    remove.mockRejectedValueOnce(new Error("busy"));
    await expect((await makeFlows()).deployToPages(session, target, () => {})).resolves.toMatchObject({ commitSha: "deadbeef" });
    expect(remove).toHaveBeenCalledTimes(2);
  });

  it("keeps the folder of a publish that is still running, however old it is", async () => {
    stubFetch([repoCreated, ...pagesFresh]);
    let finishPush!: (r: unknown) => void;
    invoke.mockImplementationOnce(() => new Promise((r) => (finishPush = r)));
    const flows = await makeFlows();
    const first = flows.deployToPages(session, target, () => {});
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledOnce());
    const firstDir = (invoke.mock.calls[0]![1] as { dir: string }).dir;

    disk({ "/appdata": [dir("deploy-staging")], "/appdata/deploy-staging": [dir(firstDir.split("/").pop()!)] });
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 5 * HOUR);
    await flows.deployToPages(session, target, () => {});
    clock.mockRestore();
    expect(removed()).toHaveLength(1);
    expect(removed()).not.toContain(firstDir);

    finishPush({ commitSha: "first" });
    await first;
    expect(removed()).toContain(firstDir);
  });
});

describe("deployToPages — desktop-only guard", () => {
  it("throws a 'push' DeployError early when not running under Tauri", async () => {
    vi.resetModules();
    vi.doMock("../tauri-fs.js", () => ({ isTauri: () => false }));
    const { createDeployFlows } = await import("./deploy-flows.svelte.js");
    const flows = createDeployFlows({ library: { id: "lib-1" }, projectSite: sampleSite });
    await expect(flows.deployToPages(session, target, () => {})).rejects.toMatchObject({ kind: "push" });
    // Restore isTauri → true (not doUnmock, which would drop the mock and let the real, node-false
    // isTauri leak into the session tests below that need the desktop guard to pass).
    vi.doMock("../tauri-fs.js", () => ({ isTauri: () => true }));
    vi.resetModules();
  });
});

// --- Task 9: sign-in flow + session state -----------------------------------------------------------

/** GitHub's `GET /user` (login lookup after auth). */
const userOk = (login: string): Route => ({ method: "GET", match: "api.github.com/user", status: 200, json: { login } });

describe("signInWithGitHub — device flow → session", () => {
  it("starts the device flow, surfaces the code, polls, and resolves a session with the fetched login", async () => {
    routeInvoke({
      gh_device_start: () => ({ userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", deviceCode: "dc-1", interval: 5, expiresIn: 900 }),
      gh_device_poll: () => ({ token: "gho_signed_in" }),
    });
    stubFetch([userOk("alice")]);
    const { signInWithGitHub } = await import("./deploy-flows.svelte.js");
    const codes: { userCode: string; verificationUri: string; expiresIn: number }[] = [];
    const result = await signInWithGitHub((c) => codes.push(c));

    // the user-facing code (userCode + verificationUri + expiresIn) is surfaced BEFORE the poll resolves.
    expect(codes).toEqual([{ userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresIn: 900 }]);
    // a fresh session carries the token in memory only — keyring persistence is the separate,
    // opt-in persistSession call (its outcome is the machine's persistFailed status, Archie-b53d).
    expect(result).toEqual({ login: "alice", token: "gho_signed_in" });

    // invoke arg shapes: camelCase clientId for start; deviceCode/interval/expiresIn threaded to poll (Q — the
    // Rust deadline guard needs expiresIn).
    const startArgs = invoke.mock.calls.find(([c]) => c === "gh_device_start")![1];
    expect(startArgs).toEqual({ clientId: "Iv1.testclientid" });
    const pollArgs = invoke.mock.calls.find(([c]) => c === "gh_device_poll")![1];
    expect(pollArgs).toEqual({ clientId: "Iv1.testclientid", deviceCode: "dc-1", interval: 5, expiresIn: 900 });
  });

  it("refuses a login that isn't a plain GitHub handle — no separator smuggling into constructed URLs", async () => {
    // `login` seeds `owner` in every github.com / *.github.io URL the app builds and opens; a response
    // carrying separators (evil.com/x → https://evil.com/x.github.io/…) must die here at the source.
    routeInvoke({
      gh_device_start: () => ({ userCode: "X", verificationUri: "u", deviceCode: "dc", interval: 5, expiresIn: 900 }),
      gh_device_poll: () => ({ token: "gho_t" }),
    });
    stubFetch([userOk("evil.com/x")]);
    const { signInWithGitHub } = await import("./deploy-flows.svelte.js");
    await expect(signInWithGitHub(() => {})).rejects.toMatchObject({ kind: "gh" });
  });

  it("surfaces a poll rejection as-is (typed DeployError from Rust)", async () => {
    routeInvoke({
      gh_device_start: () => ({ userCode: "X", verificationUri: "u", deviceCode: "dc", interval: 5, expiresIn: 900 }),
      gh_device_poll: () => { throw { kind: "expired", message: "The sign-in code expired." }; },
    });
    const { signInWithGitHub } = await import("./deploy-flows.svelte.js");
    await expect(signInWithGitHub(() => {})).rejects.toMatchObject({ kind: "expired" });
  });
});

describe("persistSession — stay signed in (Q-12)", () => {
  it("saves the token to the keyring and reports the outcome honestly", async () => {
    routeInvoke({ gh_token_save: () => true });
    const { persistSession } = await import("./deploy-flows.svelte.js");
    expect(await persistSession({ login: "alice", token: "gho_x" })).toBe(true);
    expect(invoke).toHaveBeenCalledWith("gh_token_save", { token: "gho_x" });
  });

  it("returns false (never throws) when the keyring is unavailable", async () => {
    routeInvoke({ gh_token_save: () => false });
    const { persistSession } = await import("./deploy-flows.svelte.js");
    expect(await persistSession({ login: "alice", token: "gho_x" })).toBe(false);
  });
});

describe("restoreSession — startup 'stay signed in' (Q-12)", () => {
  it("loads a stored token, validates it, and returns the restored session", async () => {
    routeInvoke({ gh_token_load: () => "gho_stored" });
    stubFetch([userOk("alice")]);
    const { restoreSession } = await import("./deploy-flows.svelte.js");
    expect(await restoreSession()).toEqual({ login: "alice", token: "gho_stored" });
  });

  it("returns null (and never fetches) when no token is stored", async () => {
    routeInvoke({ gh_token_load: () => null });
    stubFetch([]);
    const { restoreSession } = await import("./deploy-flows.svelte.js");
    expect(await restoreSession()).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("clears a revoked token (401) and returns null, never throwing", async () => {
    const cleared: number[] = [];
    routeInvoke({ gh_token_load: () => "gho_revoked", gh_token_clear: () => void cleared.push(1) });
    stubFetch([{ method: "GET", match: "api.github.com/user", status: 401, json: { message: "Bad credentials" } }]);
    const { restoreSession } = await import("./deploy-flows.svelte.js");
    expect(await restoreSession()).toBeNull();
    expect(cleared).toHaveLength(1); // the stale token is forgotten
  });

  it("returns null WITHOUT clearing on a transient validation failure (token may still be good)", async () => {
    const cleared: number[] = [];
    routeInvoke({ gh_token_load: () => "gho_maybe", gh_token_clear: () => void cleared.push(1) });
    stubFetch([{ method: "GET", match: "api.github.com/user", status: 500, json: {} }]);
    const { restoreSession } = await import("./deploy-flows.svelte.js");
    expect(await restoreSession()).toBeNull();
    expect(cleared).toHaveLength(0); // a 5xx is not "revoked" — keep the token for next launch
  });
});

describe("signOut — forget the token", () => {
  it("clears the keyring token", async () => {
    const cleared: number[] = [];
    routeInvoke({ gh_token_clear: () => void cleared.push(1) });
    const { signOut } = await import("./deploy-flows.svelte.js");
    await signOut();
    expect(cleared).toHaveLength(1);
  });
});

// --- Task 13: repo pre-flight + picker + Pages recheck (machine deps) --------------------------------
// These three module-level exports are the seams the publish machine consumes as OPTIONAL injected deps
// (checkRepoExists? / listRepos? / recheckPages?). The session's token is a request CREDENTIAL only —
// it never appears in a return value (boolean / string[] / boolean).

describe("checkRepoExists — new-site name pre-flight", () => {
  it("returns true when the repo already exists (200)", async () => {
    stubFetch([{ method: "GET", match: "api.github.com/repos/alice/my-exhibit", status: 200, json: { id: 1 } }]);
    const { checkRepoExists } = await import("./deploy-flows.svelte.js");
    expect(await checkRepoExists(session, target)).toBe(true);
  });

  it("returns false when the repo is free (404) — the name is available", async () => {
    stubFetch([{ method: "GET", match: "api.github.com/repos/alice/my-exhibit", status: 404, json: { message: "Not Found" } }]);
    const { checkRepoExists } = await import("./deploy-flows.svelte.js");
    expect(await checkRepoExists(session, target)).toBe(false);
  });

  it("throws a typed 'gh' DeployError (carrying the status) on any other response", async () => {
    stubFetch([{ method: "GET", match: "api.github.com/repos/alice/my-exhibit", status: 500, json: { message: "boom" } }]);
    const { checkRepoExists } = await import("./deploy-flows.svelte.js");
    await expect(checkRepoExists(session, target)).rejects.toMatchObject({ kind: "gh", status: 500 });
  });
});

describe("listRepos — the author's repos for the update picker", () => {
  it("returns bare repo NAME strings (not objects)", async () => {
    stubFetch([{ method: "GET", match: "api.github.com/user/repos", status: 200, json: [{ name: "voynich-folios" }, { name: "my-exhibit" }] }]);
    const { listRepos } = await import("./deploy-flows.svelte.js");
    expect(await listRepos(session)).toEqual(["voynich-folios", "my-exhibit"]);
  });

  it("drops entries with no usable name and tolerates a non-array body", async () => {
    stubFetch([{ method: "GET", match: "api.github.com/user/repos", status: 200, json: [{ name: "ok" }, {}, { name: 42 }] }]);
    const { listRepos } = await import("./deploy-flows.svelte.js");
    expect(await listRepos(session)).toEqual(["ok"]);
    stubFetch([{ method: "GET", match: "api.github.com/user/repos", status: 200, json: { message: "x" } }]);
    expect(await listRepos(session)).toEqual([]);
  });

  it("throws a typed 'gh' DeployError (with status) when GitHub rejects the listing", async () => {
    stubFetch([{ method: "GET", match: "api.github.com/user/repos", status: 401, json: { message: "Bad credentials" } }]);
    const { listRepos } = await import("./deploy-flows.svelte.js");
    await expect(listRepos(session)).rejects.toMatchObject({ kind: "gh", status: 401 });
  });
});

describe("recheckPages — manual-pages fallback [I did it — recheck]", () => {
  it("returns true when Pages is now enabled for our branch (404 → POST 201)", async () => {
    stubFetch([{ method: "GET", match: "/pages", status: 404 }, { method: "POST", match: "/pages", status: 201 }]);
    const { recheckPages } = await import("./deploy-flows.svelte.js");
    expect(await recheckPages(session, target)).toBe(true);
  });

  it("treats an already-existing Pages site (409) as on", async () => {
    stubFetch([{ method: "GET", match: "/pages", status: 404 }, { method: "POST", match: "/pages", status: 409 }]);
    const { recheckPages } = await import("./deploy-flows.svelte.js");
    expect(await recheckPages(session, target)).toBe(true);
  });

  it("returns false when Pages still serves a different branch (never repointed)", async () => {
    stubFetch([{ method: "GET", match: "/pages", status: 200, json: { source: { branch: "main" } } }]);
    const { recheckPages } = await import("./deploy-flows.svelte.js");
    expect(await recheckPages(session, target)).toBe(false);
  });
});

describe("deviceFlowAvailable — fork-safe gate", () => {
  it("is true when the build ships an OAuth client id", async () => {
    const { deviceFlowAvailable } = await import("./deploy-flows.svelte.js");
    expect(deviceFlowAvailable).toBe(true);
  });

  it("is false — and signInWithGitHub refuses — when githubOAuthClientId is empty", async () => {
    vi.resetModules();
    vi.doMock("../../../../archie.config.json", () => ({ default: { githubOAuthClientId: "", deployToPages: true } }));
    const mod = await import("./deploy-flows.svelte.js");
    expect(mod.deviceFlowAvailable).toBe(false);
    await expect(mod.signInWithGitHub(() => {})).rejects.toMatchObject({ kind: "device-flow-disabled" });
    vi.doUnmock("../../../../archie.config.json");
    vi.resetModules();
  });
});
