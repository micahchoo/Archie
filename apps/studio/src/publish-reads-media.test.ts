// Whoever removes unused media asks `readsMedia` first: a copy that is still being made needs the files of the library
// it began with. Every way out has to count, from its first read until nothing of it can read any more.
import { beforeEach, expect, it, vi } from "vitest";
import { asExhibitId, asLibraryId, asObjectId, type GitHubTarget, type Library } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";
import { publishDeps } from "./fake-publish-deps.js";

/** A step that waits until the test lets it go, by name. */
const h = vi.hoisted(() => {
  const held = { at: "", reached: () => {}, go: () => {} };
  const pass = (step: string) => (held.at !== step ? undefined : new Promise<void>((go) => { held.go = go; held.reached(); }));
  return { held, pass };
});
vi.mock("@render/core", async (original) => ({
  ...(await original<typeof import("@render/core")>()),
  publishToGitHub: async () => { await h.pass("the push"); return {}; },
}));
vi.mock("./store.js", async (original) => ({
  ...(await original<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  assertLibraryStays: async () => {},
  readAssetBlob: async () => { await h.pass("a picture"); return new Blob(["x"]); },
  readThumbBytes: async () => null,
  storedThumbNames: async () => new Set(),
  assetSize: async () => { await h.pass("the size"); return 1; },
}));
vi.mock("./binding.js", async (original) => ({
  ...(await original<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false, saveZipToDisk: async (_: unknown, name: string) => ({ name }), saveBagZip: async () => "bag", downloadHtml: () => {},
}));
vi.mock("./folder-backend.js", async (original) => {
  const { MemoryFilesystem } = await import("@render/core");
  return { ...(await original<typeof import("./folder-backend.js")>()), pickFolderBinding: async () => ({ name: "site", fs: new MemoryFilesystem() }) };
});
import { createPublishFlows } from "./publish-flows.svelte.js";

const library: Library = {
  id: asLibraryId("lib"), title: "L",
  exhibits: [{ id: asExhibitId("ex"), slug: "ex", title: "E", objects: [{ id: asObjectId("o"), source: "/assets/p.jpg", label: "p", width: 10, height: 10 }] }],
};
const target = { owner: "o", repo: "r", branch: "gh-pages", token: "t" } as GitHubTarget;
type Flows = ReturnType<typeof createPublishFlows>;
const ways: [string, string, (f: Flows) => Promise<unknown>][] = [
  ["the working copy", "a picture", (f) => f.downloadProjectZip()],
  ["the working copy, while its size is asked", "the size", (f) => f.downloadProjectZip()],
  ["a copy for others", "a picture", (f) => f.download()],
  ["a deposit copy", "a picture", (f) => f.depositBag()],
  ["the single file", "a picture", (f) => f.exportSelfContained()],
  ["a website folder", "a picture", (f) => f.localPublishFolder()],
  ["a preview", "a picture", (f) => f.previewTree()],
  ["GitHub, while the site is made", "a picture", (f) => f.publish(target)],
  ["GitHub, while the files are sent", "the push", (f) => f.publish(target)],
];
beforeEach(() => { stubLocalStorage(); h.held.at = ""; for (const say of ["warn", "info"] as const) vi.spyOn(console, say).mockImplementation(() => {}); });

it.each(ways)("%s", async (_, step, start) => {
  const flows = createPublishFlows(publishDeps(() => library));
  expect(flows.readsMedia).toBe(false);
  h.held.at = step;
  const reached = new Promise<void>((r) => { h.held.reached = r; });
  const run = start(flows);
  await reached;
  expect(flows.readsMedia).toBe(true);
  h.held.at = "";
  h.held.go();
  await run;
  expect(flows.readsMedia).toBe(false);
});

it("a copy that fails has ended", async () => {
  const flows = createPublishFlows(publishDeps(() => library, { loadAllLogs: async () => { throw new Error("no"); } }));
  await expect(flows.download()).rejects.toThrow("no");
  expect(flows.readsMedia).toBe(false);
});
