// The self-contained tree (Archie-e09d), wired into Studio's site sinks by Archie-c367.
//
// e09d proved the MECHANISM against a bare static server: 10/10 drive assertions off a published
// tree, red-green 5/10 with the bundle omitted. What it did not do — and said so — was wire it into
// any app. This suite is that wiring's gate, and it MEASURES THE ARTIFACT rather than the exit code:
// the built tree either contains `_viewer/archie-viewer.js` or it does not.
//
// WHICH SINKS, and this is the whole point of the suite:
//   • the GitHub push, the desktop deploy projection, and the folder DESTINATION carry it — they all
//     produce a site somebody visits;
//   • the `.archie.zip` does NOT — a zip is opened BY a viewer, so carrying one is redundancy;
//   • the binding store's folder AUTOSAVE does not either — it is the author's
//     working copy, and +959 KB on every autosave buys nothing.
// Those four claims are one `expect` each, because each is a separate call site that could regress
// on its own.
import { readdirSync, readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, collectFiles, asLibraryId, asExhibitId, asObjectId,
  type Library, type FileContent, type FsDirectory,
} from "@render/core";

const h = vi.hoisted(() => ({
  pushed: null as Record<string, FileContent> | null,
  zipFs: null as ZipFilesystem | null,
  picked: null as MemoryFilesystem | null,
}));

vi.mock("@render/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@render/core")>();
  return {
    ...actual,
    publishToGitHub: async (files: Record<string, FileContent>) => {
      h.pushed = files;
      return { commitUrl: "https://github.com/o/r/commit/deadbeef", pagesUrl: "https://o.github.io/r/", pagesEnabled: true };
    },
  };
});

vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
}));

// Force the EAGER zip path and capture the archive instead of writing it — the real
// `saveProjectZip` → `publishInto` → `publishOpts()` chain, same shape as publish-base-wiring.
vi.mock("./binding.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: ZipFilesystem, name: string) => { h.zipFs = fs; return { name }; },
}));

// The native picker cannot run here.
vi.mock("./folder-backend.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./folder-backend.js")>()),
  pickFolderBinding: async () => ({ fs: (h.picked = new MemoryFilesystem()), name: "site" }),
}));

import { createPublishFlows } from "./publish-flows.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";

const SLUG = "voynich";
const VIEWER_ENTRY = "_viewer/archie-viewer.js";

const library = (): Library => ({
  id: asLibraryId("lib-1"),
  title: "Test Library",
  exhibits: [{
    id: asExhibitId("ex-1"),
    slug: SLUG,
    title: "Folios",
    objects: [{ id: asObjectId("o1"), source: "https://example.org/iiif/1/info.json", label: "f1", width: 800, height: 600 }],
  }],
});

const deps = () => publishDeps(library, { canFolder: () => true, currentZipName: () => "test.archie.zip" });

/** Every path in a built tree — via `collectFiles`, the same walker the GitHub push flattens with,
 *  so this reads the tree exactly as a real publish does. */
async function paths(root: FsDirectory): Promise<string[]> {
  return Object.keys(await collectFiles(root));
}

beforeEach(() => { h.pushed = null; h.zipFs = null; });

describe("the published tree carries its own reader (Archie-e09d)", () => {
  it("the folder DESTINATION writes _viewer/ and a viewer.html beside it", async () => {
    await createPublishFlows(deps()).localPublishFolder();

    const files = await collectFiles(await h.picked!.root());
    const all = Object.keys(files);
    expect(all, "the bundle entry must be in the tree, not merely available to it").toContain(VIEWER_ENTRY);
    expect(all).toContain("viewer.html");
    // Pages runs Jekyll, which owns `_`-prefixed top-level directories — without this guard the
    // whole `_viewer/` disappears on the one host most likely to serve it.
    expect(all).toContain(".nojekyll");
    // The files of packages/archie-viewer/dist as they are, and the fonts: a part that is missing fails for a visitor only.
    const dist = new URL("../../../packages/archie-viewer/dist/", import.meta.url);
    const parts = readdirSync(dist);
    // The fonts that the page declares, and their licences. FOP VHS may not be given on.
    const fonts = readdirSync(new URL("../public/fonts/", import.meta.url)).filter((name) => /^(source-|LARAZ-Regular|OFL|LICENSE|fonts\.css)/.test(name));
    expect(fonts.length).toBeGreaterThan(20);
    expect(parts.length).toBeGreaterThan(10);
    expect(all.filter((p) => p.startsWith("_viewer/")).sort()).toEqual([...parts, ...fonts].map((name) => `_viewer/${name}`).sort());
    for (const name of parts) expect(files[`_viewer/${name}`]).toEqual({ text: readFileSync(new URL(name, dist), "utf8") });
  });

  it("the GitHub push carries it too — the destination that most needs a self-contained tree", async () => {
    const flows = createPublishFlows(deps());
    await flows.publish({ owner: "o", repo: "r", branch: "gh-pages", token: "t" });
    expect(h.pushed, "the push never ran").not.toBeNull();
    expect(Object.keys(h.pushed!)).toContain(VIEWER_ENTRY);
  });

  it("the .archie.zip does NOT — a zip is opened BY a viewer, so carrying one is redundancy", async () => {
    const flows = createPublishFlows(deps());
    expect(await flows.downloadProjectZip()).toBe(true);
    expect(h.zipFs).not.toBeNull();
    const all = await paths(await h.zipFs!.root());
    expect(all).not.toContain(VIEWER_ENTRY);
    expect(all.filter((p) => p.startsWith("_viewer/"))).toEqual([]);
    // …and it is a real tree either way, so this is not passing because nothing was written.
    expect(all).toContain(`${SLUG}/manifest.json`);
  });

  it("the binding store's folder AUTOSAVE does not — a different job", async () => {
    // Paying +959 KB there, repeatedly, for a reader nobody opens in a working folder would be a regression
    // introduced by a feature that never intended to touch this path.
    const fs = new MemoryFilesystem();
    await createPublishFlows(deps()).writeToFolder(fs);
    const all = await paths(await fs.root());
    expect(all).not.toContain(VIEWER_ENTRY);
    expect(all).toContain(`${SLUG}/manifest.json`);
  });
});

describe("the page-not-found page goes where the reader does: into a website, not into a working copy", () => {
  const NOT_FOUND = "404.html";

  it("the folder destination and both ways to the web have it, so the finding about it is gone", async () => {
    await createPublishFlows(deps()).localPublishFolder();
    expect(await paths(await h.picked!.root())).toContain(NOT_FOUND);

    const token = createPublishFlows(deps());
    await token.publish({ owner: "o", repo: "r", branch: "gh-pages", token: "t" });
    const page = h.pushed![NOT_FOUND] as { text: string };
    expect(page.text).toContain('href="https://o.github.io/r/index.html"');

    const desktop = createPublishFlows(deps());
    expect(await paths(await (await desktop.projectSiteFs("https://o.github.io/r/")).root())).toContain(NOT_FOUND);

    for (const flows of [token, desktop]) {
      // The rights finding shows that the check ran.
      expect(flows.preflight.map((f) => f.code)).toEqual(["rights-gap"]);
    }
  });

  it("opening the web form reports nothing about it either, before an address is typed", async () => {
    const flows = createPublishFlows(deps());
    await flows.openPublish();
    await vi.waitFor(() => expect(flows.preflight.map((f) => f.code)).toEqual(["rights-gap"]));
  });

  it("the author's own folder and the .archie.zip do not have it", async () => {
    const fs = new MemoryFilesystem();
    await createPublishFlows(deps()).writeToFolder(fs);
    expect(await paths(await fs.root())).not.toContain(NOT_FOUND);
    await createPublishFlows(deps()).downloadProjectZip();
    expect(await paths(await h.zipFs!.root())).not.toContain(NOT_FOUND);
  });
});
