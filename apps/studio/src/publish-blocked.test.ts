// A library with a Git LFS placeholder in place of an image must not reach the web, by either way out:
// the desktop deploy and the token form. The flows, the projection and the preflight are real. Only the
// stored bytes, the network and the desktop's own commands are stubbed.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { asExhibitId, asLibraryId, asObjectId, type GitHubTarget, type Library } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";

const POINTER = "version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 12345\n";
const h = vi.hoisted(() => ({
  stored: {} as Record<string, string | undefined>,
  /** The next read of a stored image waits for this. */
  heldRead: null as null | Promise<void>,
  pushed: null as unknown,
  pushes: 0,
  invoked: [] as string[],
  staged: 0,
}));

vi.mock("@render/core", async (original) => ({
  ...(await original<typeof import("@render/core")>()),
  publishToGitHub: async (files: unknown) => { h.pushes++; h.pushed = files; return { commitUrl: "c", pagesUrl: "p", pagesEnabled: true }; },
}));
vi.mock("./store.js", async (original) => ({
  ...(await original<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
  assertLibraryStays: async () => {},
  readAssetBlob: async (_slug: string, name: string) => {
    const held = h.heldRead;
    h.heldRead = null;
    await held;
    return h.stored[name] === undefined ? null : new Blob([h.stored[name]]);
  },
  readThumbBytes: async () => null,
  storedThumbNames: async () => new Set(),
}));
vi.mock("./tauri-fs.js", async (original) => ({ ...(await original<typeof import("./tauri-fs.js")>()), isTauri: () => true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async (cmd: string) => { h.invoked.push(cmd); return { commitSha: "deadbeef" }; } }));
vi.mock("@tauri-apps/api/path", () => ({ appDataDir: async () => "/data", sep: () => "/", join: async (...p: string[]) => p.join("/") }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  mkdir: async () => {}, remove: async () => {}, readDir: async () => [], writeFile: async () => { h.staged++; },
}));

import { createDeployFlows } from "./deploy/deploy-flows.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";
import { createPublishFlows } from "./publish-flows.svelte.js";

const library: Library = {
  id: asLibraryId("lib"), title: "L",
  exhibits: [{
    id: asExhibitId("ex"), slug: "ex", title: "E",
    objects: ["plate.jpg"].map((name) => ({ id: asObjectId(name), source: `/assets/${name}`, label: name, width: 10, height: 10 })),
  }],
};

type Flows = ReturnType<typeof createPublishFlows>;
const target = { owner: "o", repo: "r", branch: "gh-pages", token: "t" } as GitHubTarget;
const ways: [string, (f: Flows) => Promise<unknown>][] = [
  ["the desktop deploy", (f) => createDeployFlows({ library: { id: "lib" }, projectSite: (url) => f.projectSiteFs(url) })
    .deployToPages({ login: "o", token: "t" }, { owner: "o", repo: "r", branch: "gh-pages" }, () => {})],
  // Pressed at once: the projection and preflight that opening the form starts are still running.
  ["the token form", async (f) => { await f.openPublish(); return f.publish(target); }],
];

beforeEach(() => {
  Object.assign(h, { stored: { "plate.jpg": POINTER }, heldRead: null, pushed: null, pushes: 0, invoked: [], staged: 0 });
  stubLocalStorage(new Map());
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 201, json: async () => ({}) })));
  vi.stubGlobal("createImageBitmap", async () => { throw new Error("not an image"); });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe.each(ways)("%s", (_name, publish) => {
  it("refuses a Git LFS placeholder before anything leaves, then publishes once the image is replaced", async () => {
    const flows = createPublishFlows(publishDeps(() => library));
    await expect(publish(flows)).rejects.toMatchObject({ message: expect.stringContaining("Nothing was published") });
    expect({ pushes: h.pushes, invoked: h.invoked, staged: h.staged, requests: vi.mocked(fetch).mock.calls.length })
      .toEqual({ pushes: 0, invoked: [], staged: 0, requests: 0 });
    expect(flows.publishBlocked).toBe(true);

    h.stored["plate.jpg"] = "jpeg";
    flows.openMenu(); // the author closed Publish to replace the image; the old finding must not lock the button
    expect(flows.publishBlocked).toBe(false);
    await publish(flows);
    expect(h.pushes + h.invoked.filter((c) => c === "gh_push_tree").length).toBe(1);
  });
});

it("a slow projection from an earlier visit does not replace the library a later visit prepared", async () => {
  h.stored["plate.jpg"] = "jpeg";
  let title = "Before", release!: () => void;
  h.heldRead = new Promise<void>((r) => { release = r; });
  const flows = createPublishFlows(publishDeps(() => ({ ...library, title }), { publishBase: () => "https://o.github.io/r/" }));
  await flows.openPublish();
  await vi.waitFor(() => expect(h.heldRead).toBeNull()); // the first projection is now waiting for an image
  title = "After";
  await flows.openPublish();
  await vi.waitFor(() => expect(flows.preflight).not.toEqual([]));
  release();
  await new Promise((r) => setTimeout(r, 20));
  await flows.publish(target);
  expect(JSON.stringify(h.pushed)).toContain("After");
});
