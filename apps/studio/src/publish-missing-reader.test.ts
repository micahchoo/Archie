// @vitest-environment jsdom
// Each deploy of Studio replaces the reader's files. A tab that stayed open then asks for files that are gone, and a site
// without a reader must not go out as if all was well. Everything here is real but the files' server, the network, the
// folder picker and the desktop's own commands.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { MemoryFilesystem, asExhibitId, asLibraryId, asObjectId, collectFiles, type Library } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";

const h = vi.hoisted(() => ({ gone: "", asked: [] as string[], folder: null as MemoryFilesystem | null, downloads: 0, staged: 0, invoked: 0 }));

vi.mock("./reader-files.js", (original) => original());
vi.mock("./store.js", async (original) => ({ ...(await original<typeof import("./store.js")>()), openExhibitStructureDirIfExists: async () => null, assertLibraryStays: async () => {} }));
vi.mock("./folder-backend.js", async (original) => ({
  ...(await original<typeof import("./folder-backend.js")>()),
  pickFolderBinding: async () => ({ fs: h.folder!, name: "site" }),
}));
vi.mock("@render/archie-viewer/single?raw", () => ({ default: '/*! Archie reader */\n/*needs ["chunk-library.js"]*/\n' }));
vi.mock("./tauri-fs.js", async (original) => ({ ...(await original<typeof import("./tauri-fs.js")>()), isTauri: () => true }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => { h.invoked++; return { commitSha: "c" }; } }));
vi.mock("@tauri-apps/api/path", () => ({ appDataDir: async () => "/data", sep: () => "/", join: async (...p: string[]) => p.join("/") }));
vi.mock("@tauri-apps/plugin-fs", () => ({ mkdir: async () => {}, remove: async () => {}, readDir: async () => [], writeFile: async () => { h.staged++; } }));

import { createDeployFlows } from "./deploy/deploy-flows.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";
import { missingPart } from "./missing-part.svelte.js";
import { createPublishFlows } from "./publish-flows.svelte.js";

const fontsCss = readFileSync("public/fonts/fonts.css", "utf8");

const library: Library = {
  id: asLibraryId("lib"), title: "L",
  exhibits: [{ id: asExhibitId("ex"), slug: "ex", title: "E", objects: [{ id: asObjectId("o1"), source: "https://example.org/iiif/1/info.json", label: "f1", width: 8, height: 6 }] }],
};

beforeEach(async () => {
  Object.assign(h, { gone: "", asked: [], folder: new MemoryFilesystem(), downloads: 0, staged: 0, invoked: 0 });
  stubLocalStorage(new Map());
  vi.stubGlobal("fetch", async (url: string | URL) => {
    const { hostname, pathname } = new URL(url);
    h.asked.push(hostname);
    return new Response(pathname.endsWith("fonts.css") ? fontsCss : "/*! Archie reader */\nvar a;export{a as b};", { status: h.gone && pathname.endsWith(h.gone) ? 404 : 200 });
  });
  URL.createObjectURL = () => { h.downloads++; return "blob:x"; };
  URL.revokeObjectURL = () => {};
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

type Flows = ReturnType<typeof createPublishFlows>;
it.each<[string, string, (f: Flows) => Promise<unknown>]>([
  ["a folder", "archie-viewer.js", (f) => f.localPublishFolder()],
  ["GitHub, with a token", "archie-viewer.js", (f) => { f.openPublish(); return f.publish({ owner: "o", repo: "r", branch: "gh-pages", token: "t" }); }],
  ["GitHub, from the desktop", "LARAZ-Regular.woff2", (f) => createDeployFlows({ library: { id: "lib" }, projectSite: (url) => f.projectSiteFs(url) })
    .deployToPages({ login: "o", token: "t" }, { owner: "o", repo: "r", branch: "gh-pages" }, () => {})],
  ["one file", "LARAZ-Regular.woff2", (f) => f.exportSelfContained()],
  ["one file, without a library of its reader", "chunk-library.js", (f) => f.exportSelfContained()],
])("publishing to %s stops when %s is gone, writes and sends nothing, and says what to do", async (_name, gone, publish) => {
  h.gone = gone;
  vi.spyOn(console, "error").mockImplementation(() => {}); // the tree that is made ahead logs its own failure
  await expect(publish(createPublishFlows(publishDeps(() => library)))).rejects.toMatchObject({
    message: expect.stringMatching(/^Nothing was published or saved.*choose Reload.*Your edits are kept/),
  });
  expect(missingPart.missing).toBe(true); // the notice with the Reload button
  expect(Object.keys(await collectFiles(await h.folder!.root()))).toEqual([]);
  expect({ downloads: h.downloads, staged: h.staged, invoked: h.invoked }).toEqual({ downloads: 0, staged: 0, invoked: 0 });
  expect(h.asked).not.toContain("api.github.com");
});

it("the same folder publish works while the files are there", async () => {
  await createPublishFlows(publishDeps(() => library)).localPublishFolder();
  expect(Object.keys(await collectFiles(await h.folder!.root()))).toEqual(expect.arrayContaining(["viewer.html", "_viewer/archie-viewer.js"]));
});
