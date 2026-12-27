// Archie-19c5 / Archie-3504 — the publish base is resolved AT PROJECTION TIME, from the destination.
//
// Two halves, both pinned here over the REAL projection (publishLibrary, static pages, IIIF manifest):
//
//   H1. `WORKING_IRI_BASE` (`https://archie.demo/`) is the AUTHORING identifier namespace and must
//       never reach a published artifact. Every assertion below greps the built tree for it.
//   H2. ORDERING. `openPublish()` bakes the tree the moment the author enters the GitHub step —
//       BEFORE any owner/repo is typed — and caches it in `cachedSite`. The browser PAT push then
//       reused that cache, so a correctly derived `pagesUrlFor(owner, repo)` arrived four steps too
//       late to reach a single id. The push must project (or re-project) once the destination exists.
//
// The relative-first decision (Archie-3504 A1) is the other side of the same coin: a folder or zip
// publish has no destination, so it emits a RELATIVE tree that is correct wherever it lands. Only a
// push knows where it is going, and only a push bakes absolutes.
//
// Harness note: `@render/core` is partially mocked so the push's file map can be captured without a
// network, and so `publishLibrary` reports the `baseUrl` each projection actually ran at — the wait
// signal for `openPublish`'s fire-and-forget background projection (without it, a test could race
// past the cache and pass against the unfixed code for the wrong reason).
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, collectFiles, asLibraryId, asExhibitId, asObjectId,
  type Library, type FileContent, type GitHubTarget, type FsDirectory,
} from "@render/core";

const h = vi.hoisted(() => ({
  /** baseUrl of every projection this test triggered, in order. */
  bases: [] as (string | undefined)[],
  /** The flattened file map the GitHub push was handed. */
  pushed: null as Record<string, FileContent> | null,
  /** The next build stops here until it is released. */
  heldBuild: null as Promise<void> | null,
  /** The eagerly-built zip filesystem, captured from the (mocked) disk save. */
  zipFs: null as ZipFilesystem | null,
}));

vi.mock("@render/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@render/core")>();
  return {
    ...actual,
    publishLibrary: async (...args: Parameters<typeof actual.publishLibrary>) => {
      h.bases.push(args[3]?.baseUrl);
      await h.heldBuild;
      return actual.publishLibrary(...args);
    },
    publishToGitHub: async (files: Record<string, FileContent>) => {
      h.pushed = files;
      return { commitUrl: "https://github.com/o/r/commit/deadbeef", pagesUrl: "https://o.github.io/r/", pagesEnabled: true };
    },
  };
});

// No OPFS in the test env: the publish path's structure probe is non-creating and returns null, and
// the object below is a remote URL (never an `asset:`), so no asset bytes are read either.
vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null,
}));

// Force the EAGER zip path (no save picker in the test env) and capture the built archive instead of
// writing it — this is the real `saveProjectZip` → `publishInto` → `publishOpts()` chain.
vi.mock("./binding.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./binding.js")>()),
  supportsStreamingZipSave: () => false,
  saveZipToDisk: async (fs: ZipFilesystem, name: string) => { h.zipFs = fs; return { name }; },
}));

import { createPublishFlows, type PublishDeps } from "./publish-flows.svelte.js";
import { openLibrarySiteId, publishBaseFor } from "./deploy/remembered.js";
import { publishDeps } from "./fake-publish-deps.js";
import { forgetLibraryForTests, openedLibrary } from "./open-library.js";
import { stubLocalStorage } from "./stub-local-storage.js";

const SLUG = "voynich";
const library: Library = {
  id: asLibraryId("lib-1"),
  title: "A Library",
  exhibits: [{
    id: asExhibitId(SLUG),
    slug: SLUG,
    title: "Voynich",
    objects: [{ id: asObjectId("o1"), source: "https://img.example/f1.jpg", label: "f1", width: 100, height: 80 }],
  }],
};

/** A library that has NEVER deployed — `publishBaseFor` returns `""`, i.e. relative ids. */
const deps = (over: Partial<PublishDeps> = {}) => publishDeps(() => library, over);

const TARGET: GitHubTarget = { owner: "micahchoo", repo: "test", branch: "gh-pages", token: "ghp_secret" };
const PAGES = "https://micahchoo.github.io/test/";

/** Every text file in a built tree, as one string per path — what a `grep` of the artifact sees. */
async function textOf(files: Record<string, FileContent>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [path, content] of Object.entries(files)) {
    if ("text" in content) out[path] = content.text;
  }
  return out;
}

async function treeText(root: FsDirectory): Promise<Record<string, string>> {
  return textOf(await collectFiles(root));
}

let stored: Map<string, string>;
beforeEach(() => {
  stored = stubLocalStorage();
  forgetLibraryForTests();
  h.heldBuild = null;
  h.bases = [];
  h.pushed = null;
  h.zipFs = null;
});

describe("the publish base is the DESTINATION's, resolved before the tree is projected (Archie-19c5 / Archie-3504)", () => {
  it("a GitHub push bakes pagesUrlFor(owner, repo) — even though openPublish cached a tree before the repo was named", async () => {
    const flows = createPublishFlows(deps());

    // The ordering hazard, reproduced exactly: the author enters the GitHub step, the projection runs
    // and caches, and ONLY THEN do owner/repo exist. Await the cached projection before pushing —
    // without this the push might re-project for the mundane reason that no cache had landed yet,
    // which would prove nothing about the reuse path.
    expect(await flows.openPublish()).toBe(true);
    await vi.waitFor(() => expect(h.bases.length).toBe(1));
    expect(h.bases[0]).toBe(""); // the pre-destination projection is relative, as it must be

    await flows.publish(TARGET);

    const files = h.pushed;
    expect(files, "the push was never handed a file map").not.toBeNull();
    const text = await textOf(files!);

    // The four spots that genuinely need an absolute (Archie-3504 A1's decided list).
    const manifest = text[`${SLUG}/manifest.json`];
    expect(manifest, "no manifest in the pushed tree").toBeDefined();
    expect(JSON.parse(manifest!).id).toBe(`${PAGES}${SLUG}/manifest.json`); // IIIF id
    const page = text[`${SLUG}/index.html`];
    expect(page, "no exhibit page in the pushed tree").toBeDefined();
    expect(page!).toContain(`<link rel="canonical" href="${PAGES}${SLUG}/index.html">`); // canonical link
    expect(page!).toContain(`<meta property="og:url" content="${PAGES}${SLUG}/index.html">`); // og:url
    expect(page!).toContain(`"url":"${PAGES}${SLUG}/index.html"`); // JSON-LD url

    // And the authoring namespace is nowhere in the artifact.
    const demo = Object.entries(text).filter(([, body]) => body.includes("archie.demo"));
    expect(demo.map(([p]) => p), "WORKING_IRI_BASE leaked into the published tree").toEqual([]);
  });

  it("a second push to the SAME destination reuses the cache — re-projection is keyed on the base, not unconditional", async () => {
    const flows = createPublishFlows(deps());
    expect(await flows.openPublish()).toBe(true);
    await vi.waitFor(() => expect(h.bases.length).toBe(1));

    await flows.publish(TARGET);
    await flows.publish(TARGET);

    expect(h.bases).toEqual(["", PAGES]); // the second push re-used the tree the first one built
  });
});

describe("a republish with a token builds the site once", () => {
  const OTHER = "https://micahchoo.github.io/other/";
  /** Studio after a reload, with this library published to TARGET before. */
  async function publishedBefore() {
    const studio = () => createPublishFlows(deps({ publishBase: () => publishBaseFor(openLibrarySiteId()) })); // as App.svelte
    await studio().publish(TARGET);
    h.bases = [];
    h.pushed = null;
    return studio();
  }
  const manifestId = async () => JSON.parse((await textOf(h.pushed!))[`${SLUG}/manifest.json`]!).id;

  it("the build that opening the form starts is the one that is pushed, also when the click comes before it ends", async () => {
    const flows = await publishedBefore();
    let release!: () => void;
    h.heldBuild = new Promise<void>((r) => { release = r; });
    await flows.openPublish();
    await vi.waitFor(() => expect(h.bases).toEqual([PAGES]));
    const push = flows.publish(TARGET);
    await new Promise((r) => setTimeout(r, 20));
    release();
    await push;
    expect(h.bases).toEqual([PAGES]);
    expect(await manifestId()).toBe(`${PAGES}${SLUG}/manifest.json`);
  });

  it("another repo builds again, at its own address", async () => {
    const flows = await publishedBefore();
    await flows.openPublish();
    await flows.publish({ ...TARGET, repo: "other" });
    expect(h.bases).toEqual([PAGES, OTHER]);
    expect(await manifestId()).toBe(`${OTHER}${SLUG}/manifest.json`);
  });

  it("an image that an import added while the form was open is published too", async () => {
    await publishedBefore();
    let now = library;
    const flows = createPublishFlows(publishDeps(() => now));
    await flows.openPublish();
    await vi.waitFor(() => expect(h.bases).toEqual([PAGES]));
    now = { ...library, exhibits: [{ ...library.exhibits[0]!, objects: [...library.exhibits[0]!.objects, { id: asObjectId("o2"), source: "https://img.example/late.jpg", label: "late", width: 9, height: 9 }] }] };
    await flows.publish(TARGET);
    expect((await textOf(h.pushed!))[`${SLUG}/manifest.json`]).toContain("late.jpg");
  });

  it("an early build that failed is built again at the click", async () => {
    const flows = await publishedBefore();
    vi.spyOn(console, "error").mockImplementation(() => {});
    h.heldBuild = Promise.reject(new Error("a read failed"));
    h.heldBuild.catch(() => {});
    await flows.openPublish();
    await vi.waitFor(() => expect(console.error).toHaveBeenCalled());
    h.heldBuild = null;
    await flows.publish(TARGET);
    expect(h.bases).toEqual([PAGES, PAGES]);
    vi.restoreAllMocks();
  });

  it("a folder save after it still has relative ids", async () => {
    const flows = await publishedBefore();
    const fs = new MemoryFilesystem();
    await flows.writeToFolder(fs);
    expect(h.bases).toEqual([""]);
    expect(JSON.parse((await treeText(await fs.root()))[`${SLUG}/manifest.json`]!).id).toBe(`${SLUG}/manifest.json`);
  });

  it("another library does not start at that repo, and the token is not stored", async () => {
    const flows = await publishedBefore();
    expect([...stored.values()].join()).not.toContain(TARGET.token);
    openedLibrary("lib-b");
    await flows.openPublish();
    await vi.waitFor(() => expect(h.bases).toEqual([""]));
  });

  it("a library opened during the early build is not pushed to the repo of the one before", async () => {
    const flows = await publishedBefore();
    vi.spyOn(console, "error").mockImplementation(() => {});
    let release!: () => void;
    h.heldBuild = new Promise<void>((r) => { release = r; });
    await flows.openPublish();
    const push = flows.publish(TARGET);
    await vi.waitFor(() => expect(h.bases).toEqual([PAGES]));
    openedLibrary("lib-b");
    release();
    await expect(push).rejects.toThrow("you opened another library");
    expect(h.pushed).toBeNull();
    vi.restoreAllMocks();
  });
});

describe("relative-first: a destination-less publish emits a tree that works at any base (Archie-3504 A1)", () => {
  it("the folder sink writes RELATIVE ids and no archie.demo", async () => {
    const flows = createPublishFlows(deps());
    const fs = new MemoryFilesystem();
    await flows.writeToFolder(fs);

    const text = await treeText(await fs.root());
    expect(h.bases).toEqual([""]);
    expect(JSON.parse(text[`${SLUG}/manifest.json`]!).id).toBe(`${SLUG}/manifest.json`);
    expect(text[`${SLUG}/index.html`]!).toContain(`<link rel="canonical" href="${SLUG}/index.html">`);
    expect(Object.entries(text).filter(([, b]) => b.includes("archie.demo")).map(([p]) => p)).toEqual([]);
    // No publish base was baked. (The static pages DO carry one deliberate absolute — the canonical
    // Viewer link from `archie.config.json`, `STATIC_PAGE_OPTS.viewerBase`. That is an outbound link
    // to a different site, not this tree's own base, so it is not what "relative-first" is about.)
    expect(Object.entries(text).filter(([, b]) => b.includes(PAGES)).map(([p]) => p)).toEqual([]);
  });

  it("the zip export writes RELATIVE ids and no archie.demo", async () => {
    const flows = createPublishFlows(deps());
    expect(await flows.downloadProjectZip()).toBe(true);

    expect(h.zipFs, "the eager zip path never ran").not.toBeNull();
    const text = await treeText(await h.zipFs!.root());
    expect(h.bases).toEqual([""]);
    expect(JSON.parse(text[`${SLUG}/manifest.json`]!).id).toBe(`${SLUG}/manifest.json`);
    expect(Object.entries(text).filter(([, b]) => b.includes("archie.demo")).map(([p]) => p)).toEqual([]);
  });

  it("a library that HAS deployed keeps baking its own live URL (never the authoring namespace)", async () => {
    const live = "https://micahchoo.github.io/test/";
    const flows = createPublishFlows(deps({ publishBase: () => live }));
    const fs = new MemoryFilesystem();
    await flows.writeToFolder(fs);

    const text = await treeText(await fs.root());
    expect(JSON.parse(text[`${SLUG}/manifest.json`]!).id).toBe(`${live}${SLUG}/manifest.json`);
    expect(Object.entries(text).filter(([, b]) => b.includes("archie.demo")).map(([p]) => p)).toEqual([]);
  });
});
