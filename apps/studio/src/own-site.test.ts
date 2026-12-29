// Each library has a site of its own. The desktop's store, start, replace, deploy and publish machine are real
// here, over memory. Only the native commands and the network are not.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, asExhibitId, asLibraryId } from "@render/core";

const h = vi.hoisted(() => ({ disk: null as unknown, pushedTo: [] as string[], onPush: async () => {} }));
vi.mock("./tauri-fs.js", async (original) => ({
  ...(await original<typeof import("./tauri-fs.js")>()),
  isTauri: () => true, defaultLibraryRoot: async () => "/library", makeTauriFilesystem: async () => h.disk,
}));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (_command: string, { repo }: { repo: string }) => { await h.onPush(); h.pushedTo.push(repo); return { commitSha: "c0ffee" }; },
}));
vi.mock("@tauri-apps/api/path", () => ({ appDataDir: async () => "/data", sep: () => "/", join: async (...p: string[]) => p.join("/") }));
vi.mock("@tauri-apps/plugin-fs", () => ({ mkdir: async () => {}, remove: async () => {}, readDir: async () => [], writeFile: async () => {} }));

import { createDeployFlows } from "./deploy/deploy-flows.svelte.js";
import { openLibrarySiteId, publishBaseFor, rememberedTarget, rememberTokenRepo, tokenRepo } from "./deploy/remembered.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { publishDeps } from "./fake-publish-deps.js";
import { createIngestFlows } from "./ingest-flows.js";
import { bootLibrary } from "./library-boot.js";
import { removeOldLibraries } from "./library-swap.js";
import { forgetLibraryForTests } from "./open-library.js";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { createPublishMachine } from "./publish-machine.svelte.js";
import { resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { saveLibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { examplesOf } from "./stub-examples.js";

const OLD_KEY = "archie:deploy:archie-studio-library";
const SITE_A = "https://alice.github.io/site-a/";
const OLD_RECORD = JSON.stringify({ target: { owner: "alice", repo: "site-a", branch: "gh-pages" }, url: SITE_A, publishedAt: 5 });
const session = { login: "alice", token: "t" };
const target = (repo: string) => ({ owner: "alice", repo, branch: "gh-pages" }) as const;
const exhibits = [{ id: "x", slug: "x", title: "X", objects: [] }];
let store: Map<string, string>;

const disk = (h.disk = new MemoryFilesystem()); // the store asks for it once
async function emptyDisk(): Promise<void> {
  const folder = await disk.root();
  const names: string[] = [];
  for await (const { name } of folder.entries()) names.push(name);
  for (const name of names) await folder.remove(name);
}
/** Start the app, as App.svelte does. */
async function start(writer = true): Promise<void> {
  forgetLibraryForTests();
  resetSaveQueueForTests();
  setWriterGate(() => writer);
  expect(await bootLibrary({ examples: examplesOf(), install: () => {}, persist: () => saveLibraryMeta({ title: "A", exhibits }) })).toBeNull();
}
/** Open another library over the stored one, as a file from a folder or a zip. */
const openAnother = () => createIngestFlows(replaceCtx()).replaceProjectFrom({ library: { id: asLibraryId("b"), title: "B", exhibits: [{ id: asExhibitId("x"), slug: "x", title: "X", objects: [] }] }, logs: {} } as never);
const home = () => rememberedTarget(openLibrarySiteId());

/** What App.svelte and Publish.svelte make of the modules. */
function publishSurface() {
  const library = { get id() { return openLibrarySiteId(); }, title: "A library" };
  const flows = createPublishFlows(publishDeps(() => ({ id: asLibraryId("l"), title: "L", exhibits: [] })));
  const { deployToPages } = createDeployFlows({ library, projectSite: (url) => flows.projectSiteFs(url) });
  return createPublishMachine({
    isTauriEnv: true, deviceFlowAvailable: true, library, initialSession: session,
    get remembered() { return home(); },
    get tokenRepo() { return tokenRepo(openLibrarySiteId()); },
    signIn: async () => session, persistSession: async () => true, signOut: async () => {}, deploy: deployToPages,
    openUrl: async () => {}, copy: async () => {},
  });
}
const settled = (m: ReturnType<typeof publishSurface>) => vi.waitFor(() => expect(m.state).not.toBe("publishing"));

beforeEach(async () => {
  await emptyDisk();
  Object.assign(h, { pushedTo: [], onPush: async () => {} });
  store = stubLocalStorage();
  vi.stubGlobal("fetch", async () => ({ ok: true, status: 201, json: async () => ({}) }));
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => { resetSaveQueueForTests(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it("a library opened after another one was published is asked for a site of its own", async () => {
  await start();
  const m = publishSurface();
  m.open();
  m.repo = "site-a";
  await m.publish();
  expect(home()?.url).toBe(SITE_A);
  m.dismissResult();
  m.open();
  expect(m.state, "the published library lost its own site").toBe("update-confirm");

  await openAnother();
  m.open();
  expect({ state: m.state, repo: m.repo, intent: m.intent, base: publishBaseFor(openLibrarySiteId()) })
    .toEqual({ state: "name-site", repo: "a-library", intent: "new", base: "" });
});

it("the site remembered before each library had its own stays with the library stored now, and only with that one", async () => {
  await start();
  store.set(OLD_KEY, OLD_RECORD);
  await start(false);
  expect(store.get(OLD_KEY), "a read-only tab changed the record").toBe(OLD_RECORD);
  await start();
  expect(home()).toEqual(JSON.parse(OLD_RECORD));
  await start();
  await removeOldLibraries();
  expect(home()?.url, "it was lost at the next start").toBe(SITE_A);

  await openAnother();
  expect(home()).toBeNull();
  await start();
  await removeOldLibraries();
  expect(home()).toBeNull();
  expect([...store.values()].join()).not.toContain("site-a"); // the library it was of is gone
});

it("a library that begins in an empty store does not get the site of the one that was there", async () => {
  await start();
  store.set(OLD_KEY, OLD_RECORD);
  await start();
  expect(home()?.url).toBe(SITE_A);
  await emptyDisk();
  await start();
  expect(home()).toBeNull();
});

it("a publish that ends after another library was opened is remembered for the first one", async () => {
  await start();
  const m = publishSurface();
  m.open();
  m.repo = "site-a";
  h.onPush = async () => { await openAnother(); };
  await m.publish();
  await settled(m);
  expect(h.pushedTo).toEqual(["site-a"]);
  expect(home()).toBeNull();
  m.open();
  expect(m.state, "the first library's result was shown for the second").toBe("name-site");
});

it("Try again does not send the library opened since to the site of the one that failed", async () => {
  await start();
  const m = publishSurface();
  m.open();
  m.repo = "site-a";
  h.onPush = async () => { await openAnother(); throw { kind: "network", message: "offline" }; };
  await m.publish();
  expect(m.state).toBe("error"); // the dialog is open on it
  h.onPush = async () => {};
  m.retryPublish();
  await settled(m);
  expect({ state: m.state, repo: m.repo, pushedTo: h.pushedTo }).toEqual({ state: "name-site", repo: "a-library", pushedTo: [] });
});

it("a library opened while the last one is being built is not published in its place", async () => {
  await start();
  let first = true;
  const flows = createPublishFlows(publishDeps(() => ({ id: asLibraryId("l"), title: "L", exhibits: [] }), {
    loadAllLogs: async () => { if (first) { first = false; await openAnother(); } return {}; },
  }));
  await expect(flows.projectSiteFs(SITE_A)).rejects.toThrow("you opened another library");
  await flows.projectSiteFs(SITE_A);
});

it("the token form is filled with the repo of the open library, and with nothing for another one", async () => {
  await start();
  rememberTokenRepo(openLibrarySiteId(), { owner: "alice", repo: "site-a", branch: "docs-site" });
  const m = publishSurface();
  const names = () => { m.open(); return [m.advOwner, m.advRepo, m.advBranch]; };
  expect(names()).toEqual(["alice", "site-a", "docs-site"]);
  m.advAddress = "alice/site-c";
  expect(names(), "what was typed was lost at the next visit").toEqual(["alice", "site-c", "docs-site"]);

  await openAnother();
  expect(names()).toEqual(["", "", "gh-pages"]);
  store.set(`archie:tokenRepo:${openLibrarySiteId()}`, JSON.stringify({ owner: "bob", repo: "site-b" }));
  const later = publishSurface();
  later.open();
  expect(later.advBranch, "a record without a branch").toBe("gh-pages");
  await start();
  await removeOldLibraries();
  expect([...store.values()].join()).not.toContain("site-a");
});
