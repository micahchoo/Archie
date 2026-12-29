import { describe, it, expect, vi, afterEach } from "vitest";
import { buildGitTree, publishToGitHub, updateLeavesOnGitHub, pagesUrlFor, whatPublishRemoves, ensureRepo, enablePagesFor, GitHubPublishError, SiteChangedError } from "./ghpages.js";
import { collectFiles, type FileContent } from "./snapshot.js";
import { localBlobShas } from "./push-delta.js";
import { publishLibrary } from "./site.js";
import { SITE_ENTRIES } from "./own-files.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { seedWritableFs } from "../fs/conformance.js";
import { appendNew } from "../spine/log.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { Library } from "../model/model.js";

// GH-Pages publish adapter core (CONTEXT: zip-primitive + per-host adapters; the GH adapter uses
// the GitHub git-trees API — "replace this tree"). The file-tree builder is pure + testable; the
// actual createBlob/tree/commit/ref fetch sequence is the thin browser/network layer.

const alice = asClientId("alice");
const base = "https://u.gh.io/lib/";
const canvas = `${base}a/canvas/o1`;
const library: Library = { id: asLibraryId("lib"), title: "Lib", exhibits: [{ id: asExhibitId("a"), slug: "a", title: "A", objects: [{ id: asObjectId("o1"), source: "https://img/a.jpg", label: "A", width: 10, height: 10 }] }] };
const logA = appendNew([], { target: { type: "SpecificResource", source: canvas, selector: { type: "FragmentSelector", value: "xywh=pixel:0,0,3,3" } }, body: { type: "TextualBody", value: "n" }, lastEditor: alice, modifiedAt: "t", now: 1 }).log;

type Route = { method?: string; match: string; status?: number; json?: unknown };
const stub = (routes: Route[]) =>
  vi.stubGlobal("fetch", vi.fn(async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    const method = (init?.method ?? "GET").toUpperCase();
    const r = routes.find((x) => u.includes(x.match) && (x.method ?? "GET") === method);
    if (!r) throw new Error(`unmocked ${method} ${u}`);
    const status = r.status ?? 200;
    return { ok: status >= 200 && status < 300, status, headers: new Headers(), json: async () => r.json ?? {} } as Response;
  }));

describe("collectFiles — flatten the published tree from the seam", () => {
  it("walks the directory recursively into a path -> FileContent map (JSON pages are text)", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library, () => logA, { baseUrl: base });
    const files = await collectFiles(await fs.root());
    expect(Object.keys(files)).toContain("collection.json");
    expect(Object.keys(files)).toContain("exhibits.json");
    expect(Object.keys(files)).toContain("a/manifest.json");
    expect(Object.keys(files).some((p) => p.startsWith("a/canvas/o1/annotations"))).toBe(true);
    expect(Object.keys(files).some((p) => p.startsWith("a/annotations/history/"))).toBe(true);
    const coll = files["collection.json"]!;
    expect("text" in coll && JSON.parse(coll.text).type).toBe("Collection");
  });

  it("keeps image assets as their own bytes, JSON as text", async () => {
    const fs = new MemoryFilesystem();
    const lib: Library = { id: asLibraryId("lib"), exhibits: [{ id: asExhibitId("c"), slug: "c", title: "C", objects: [{ id: asObjectId("o1"), source: "/assets/pic.png", label: "Imported", width: 4, height: 4 }] }] };
    const bytes = new Uint8Array([0, 1, 254, 255]).buffer; // non-UTF8 bytes
    await publishLibrary(fs, lib, () => [], { baseUrl: base, getAsset: async () => bytes });
    const files = await collectFiles(await fs.root());
    const asset = files["c/assets/pic.png"]!;
    expect(asset).toEqual({ bytes: new Uint8Array([0, 1, 254, 255]) });
    expect("text" in files["c/manifest.json"]!).toBe(true);
  });

  it.each(["mov", "m4v", "ogv", "oga", "opus", "flac", "aac", "heic"])("keeps the non-UTF-8 bytes of a .%s file", async (ext) => {
    const fs = new MemoryFilesystem();
    await seedWritableFs(fs, { [`clip.${ext}`]: new Uint8Array([0, 1, 254, 255]) });
    const files = await collectFiles(await fs.root());
    expect(files[`clip.${ext}`]).toEqual({ bytes: new Uint8Array([0, 1, 254, 255]) });
  });
});

describe("buildGitTree — GitHub git-trees payload (replace-this-tree)", () => {
  it("maps text → inline content + binary → entries with the bytes, sorted by path", async () => {
    const fs = new MemoryFilesystem();
    const lib: Library = { id: asLibraryId("lib"), exhibits: [{ id: asExhibitId("c"), slug: "c", title: "C", objects: [{ id: asObjectId("o1"), source: "/assets/pic.png", label: "Imported", width: 4, height: 4 }] }] };
    await publishLibrary(fs, lib, () => [], { baseUrl: base, getAsset: async () => new Uint8Array([1, 2, 3]).buffer });
    const tree = buildGitTree(await collectFiles(await fs.root()));
    expect(tree.length).toBeGreaterThanOrEqual(4);
    for (const e of tree) {
      expect(e.mode).toBe("100644");
      expect(e.type).toBe("blob");
      expect("content" in e || "bytes" in e).toBe(true);
    }
    const assetEntry = tree.find((e) => e.path === "c/assets/pic.png")!;
    expect(assetEntry).toMatchObject({ bytes: new Uint8Array([1, 2, 3]) });
    const paths = tree.map((e) => e.path);
    expect([...paths].sort()).toEqual(paths); // sorted
  });
});

describe("pagesUrlFor — project- vs user-site address", () => {
  it("a normal repo → project site at /{repo}/", () => {
    expect(pagesUrlFor("alice", "my-exhibit")).toBe("https://alice.github.io/my-exhibit/");
  });
  it("an {owner}.github.io repo → user/org site at root (case-insensitive)", () => {
    expect(pagesUrlFor("Alice", "alice.github.io")).toBe("https://Alice.github.io/");
  });
});

describe("publishToGitHub — network sequence + error mapping (mocked fetch)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const files = { "index.json": { text: "{}" }, "a/assets/pic.png": { bytes: new Uint8Array([0, 1, 2]) } };
  const target = { owner: "alice", repo: "exhibit", token: "github_pat_x" };
  const happy: Route[] = [
    { method: "POST", match: "/git/blobs", json: { sha: "blob1" } },
    { method: "GET", match: "/git/ref/heads/", status: 404 }, // fresh branch
    { method: "POST", match: "/git/trees", json: { sha: "tree1" } },
    { method: "POST", match: "/git/commits", json: { sha: "c1", html_url: "https://github.com/alice/exhibit/commit/c1" } },
    { method: "POST", match: "/git/refs", json: {} },
  ];

  it("uploads blobs, creates tree/commit/ref, enables Pages, returns commit + pages URL", async () => {
    stub([...happy, { method: "GET", match: "/pages", status: 404 }, { method: "POST", match: "/pages", status: 201 }]);
    const res = await publishToGitHub({ ...files }, target);
    expect(res.commitUrl).toBe("https://github.com/alice/exhibit/commit/c1");
    expect(res.pagesUrl).toBe("https://alice.github.io/exhibit/");
    expect(res.pagesEnabled).toBe(true);
    expect(vi.mocked(fetch)).toHaveBeenCalledWith("https://api.github.com/repos/alice/exhibit/git/refs", expect.objectContaining({
      method: "POST", body: JSON.stringify({ ref: "refs/heads/gh-pages", sha: "c1" }),
    }));
  });

  it("a bad token (401) on tree creation rejects with an actionable cause, not undefined.sha", async () => {
    stub([
      { method: "POST", match: "/git/blobs", json: { sha: "blob1" } },
      { method: "GET", match: "/git/ref/heads/", status: 404 },
      { method: "POST", match: "/git/trees", status: 401, json: { message: "Bad credentials" } },
    ]);
    const err = await publishToGitHub({ ...files }, target).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(GitHubPublishError);
    expect((err as Error).message).toMatch(/token/i);
  });

  it("a missing repo (404) on blob upload names the repo, not a cryptic sha error", async () => {
    // The ref lookup runs first now (the incremental push needs the base commit before it uploads).
    // A missing repo 404s there too, which reads as "fresh branch" — so the blob POST is still the
    // step that surfaces the cause, exactly as before.
    stub([
      { method: "GET", match: "/git/ref/heads/", status: 404 },
      { method: "POST", match: "/git/blobs", status: 404, json: { message: "Not Found" } },
    ]);
    await expect(publishToGitHub({ ...files }, target)).rejects.toThrow(/find that repository/i);
  });

  it("publish still succeeds when Pages can't be enabled (no scope) — pagesEnabled=false", async () => {
    stub([...happy, { method: "GET", match: "/pages", status: 404 }, { method: "POST", match: "/pages", status: 403 }]);
    const res = await publishToGitHub({ ...files }, target);
    expect(res.commitUrl).toBe("https://github.com/alice/exhibit/commit/c1");
    expect(res.pagesEnabled).toBe(false);
  });

  it("Pages already serving OUR branch → pagesEnabled=true (no write)", async () => {
    stub([...happy, { method: "GET", match: "/pages", json: { source: { branch: "gh-pages" } } }]);
    const res = await publishToGitHub({ ...files }, target);
    expect(res.pagesEnabled).toBe(true);
  });

  it("reports progress: uploading (counted) → committing → enabling-pages", async () => {
    stub([...happy, { method: "GET", match: "/pages", status: 404 }, { method: "POST", match: "/pages", status: 201 }]);
    const seen: string[] = [];
    let lastUpload = { done: -1, total: -1 };
    await publishToGitHub({ ...files }, target, (p) => {
      seen.push(p.phase);
      if (p.phase === "uploading") lastUpload = { done: p.done, total: p.total };
    });
    expect(seen).toContain("uploading");
    expect(seen).toContain("committing");
    expect(seen).toContain("enabling-pages");
    expect(lastUpload).toEqual({ done: 1, total: 1 }); // one binary asset (pic.png), fully uploaded
    expect(seen).toContain("comparing"); // the incremental read of what the branch already holds
    expect(seen.indexOf("comparing")).toBeLessThan(seen.indexOf("uploading")); // before, or it can't help
    expect(seen.indexOf("committing")).toBeLessThan(seen.indexOf("enabling-pages")); // ordered
  });

  it("Pages serving a DIFFERENT branch → left untouched, pagesEnabled=false (no silent repoint)", async () => {
    const putSpy = { method: "PUT" as const, match: "/pages", status: 200 };
    stub([...happy, { method: "GET", match: "/pages", json: { source: { branch: "main" } } }, putSpy]);
    const res = await publishToGitHub({ ...files }, target);
    expect(res.pagesEnabled).toBe(false);
    // No PUT was issued (the mock would throw "unmocked PUT" only if we tried a method with no route —
    // here the route exists; assert via the fetch mock that PUT was never called).
    const calls = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    expect(calls.some(([, init]) => (init?.method ?? "GET").toUpperCase() === "PUT")).toBe(false);
  });
});

describe("publishToGitHub — incremental push: upload only what GitHub can't already name (Archie-53e3)", () => {
  afterEach(() => vi.unstubAllGlobals());

  const calls = () => (globalThis.fetch as unknown as { mock: { calls: [string | URL, RequestInit?][] } }).mock.calls;
  /** Every `POST /git/blobs` this publish made — the request the ticket is about. */
  const blobPosts = () => calls().filter(([u, i]) => String(u).includes("/git/blobs") && (i?.method ?? "GET").toUpperCase() === "POST");
  /** The `tree` array the publish actually POSTed. */
  const pushedTree = (): { path: string; sha?: string; content?: string }[] => {
    const call = calls().find(([u, i]) => String(u).endsWith("/git/trees") && (i?.method ?? "GET").toUpperCase() === "POST");
    return JSON.parse(String(call![1]!.body)).tree;
  };

  // A small tile-ish library: two JSON pages and three binary assets.
  const tile1Base64 = Buffer.from([2, 2, 2]).toString("base64");
  const files: Record<string, FileContent> = {
    "collection.json": { text: '{"type":"Collection"}' },
    "a/manifest.json": { text: '{"id":"a"}' },
    "a/tiles/0.jpg": { bytes: new Uint8Array([1, 1, 1]) },
    "a/tiles/1.jpg": { bytes: new Uint8Array([2, 2, 2]) },
    "a/tiles/2.jpg": { bytes: new Uint8Array([3, 3, 3]) },
  };
  const target = { owner: "alice", repo: "exhibit", token: "github_pat_x" };

  /** Routes for a repo whose gh-pages branch ALREADY holds `remotePaths` (path -> blob sha). */
  const withExistingBranch = (remotePaths: Record<string, string>, opts?: { truncated?: boolean; treeStatus?: number; topStatus?: number }): Route[] => [
    { method: "POST", match: "/git/blobs", json: { sha: "freshly-uploaded" } },
    { method: "GET", match: "/git/ref/heads/", json: { object: { sha: "base-commit" } } },
    { method: "GET", match: "/git/commits/", json: { tree: { sha: "base-tree" } } },
    {
      method: "GET", match: "?recursive=1", status: opts?.treeStatus ?? 200,
      json: {
        truncated: opts?.truncated ?? false,
        tree: Object.entries(remotePaths).map(([path, sha]) => ({ path, type: "blob", mode: "100644", sha })),
      },
    },
    { // the top folder alone, which is asked for when the whole listing gives nothing
      method: "GET", match: "/git/trees/base-tree", status: opts?.topStatus ?? 200,
      json: { truncated: false, tree: Object.entries(remotePaths).filter(([path]) => !path.includes("/")).map(([path, sha]) => ({ path, type: "blob", mode: "100644", sha })) },
    },
    { method: "POST", match: "/git/trees", json: { sha: "tree1" } },
    { method: "POST", match: "/git/commits", json: { sha: "c1", html_url: "https://github.com/alice/exhibit/commit/c1" } },
    { method: "PATCH", match: "/git/refs/heads/", json: {} },
    { method: "GET", match: "/pages", json: { source: { branch: "gh-pages" } } },
  ];

  /** The real published tree as GitHub would have stored it — computed, never hand-written. */
  const remoteMirror = async (over: Partial<Record<keyof typeof files, string>> = {}) => {
    const shas = await localBlobShas(files);
    return { ...shas, ...over } as Record<string, string>;
  };

  it("an UNCHANGED republish makes ZERO blob uploads and references every existing sha", async () => {
    stub(withExistingBranch(await remoteMirror()));
    const res = await publishToGitHub({ ...files }, target);
    expect(blobPosts()).toHaveLength(0);
    expect(res.commitUrl).toBe("https://github.com/alice/exhibit/commit/c1");
    // Every entry names a sha; not one carries bytes. (The text pages are referenced too — that also
    // shrinks the tree POST, which on a real library is the JSON half of the payload.)
    const tree = pushedTree();
    expect(tree).toHaveLength(5);
    expect(tree.filter((e) => "content" in e)).toHaveLength(0);
    const shas = await localBlobShas(files);
    expect(Object.fromEntries(tree.map((e) => [e.path, e.sha]))).toEqual(shas);
  });

  it("a file that only has another NAME or folder now is not uploaded again (ADR-0034)", async () => {
    const { "a/tiles/0.jpg": was, ...rest } = await remoteMirror();
    stub(withExistingBranch({ ...rest, "old/01-Visit_to_the_clinic.jpg": was! }));
    await publishToGitHub({ ...files }, target);
    expect(blobPosts()).toHaveLength(0);
    expect(pushedTree().find((e) => e.path === "a/tiles/0.jpg")!.sha).toBe(was);
    expect(pushedTree().map((e) => e.path)).not.toContain("old/01-Visit_to_the_clinic.jpg");
  });

  it("a ONE-OBJECT edit uploads exactly that file — the other two tiles are referenced", async () => {
    // The remote holds a STALE sha for tile 1; everything else is current.
    stub(withExistingBranch(await remoteMirror({ "a/tiles/1.jpg": "stale-sha-for-tile-1" })));
    let lastUpload = { done: -1, total: -1, unchanged: -1 };
    await publishToGitHub({ ...files }, target, (p) => {
      if (p.phase === "uploading") lastUpload = { done: p.done, total: p.total, unchanged: p.unchanged };
    });

    const posts = blobPosts();
    expect(posts).toHaveLength(1);
    // …and it is the CHANGED tile's bytes, not just "some upload happened".
    expect(JSON.parse(String(posts[0]![1]!.body))).toEqual({ content: tile1Base64, encoding: "base64" });

    const tree = Object.fromEntries(pushedTree().map((e) => [e.path, e]));
    expect(tree["a/tiles/1.jpg"]!.sha).toBe("freshly-uploaded");
    const shas = await localBlobShas(files);
    expect(tree["a/tiles/0.jpg"]!.sha).toBe(shas["a/tiles/0.jpg"]);
    expect(tree["a/tiles/2.jpg"]!.sha).toBe(shas["a/tiles/2.jpg"]);

    // The progress model can now tell an incremental republish from a full one (the ticket's UX note).
    expect(lastUpload).toEqual({ done: 1, total: 1, unchanged: 4 });
  });

  it("a changed TEXT page goes inline (0 requests) while its unchanged neighbour is referenced", async () => {
    stub(withExistingBranch(await remoteMirror({ "a/manifest.json": "stale-manifest-sha" })));
    await publishToGitHub({ ...files }, target);
    expect(blobPosts()).toHaveLength(0); // text never costs a blob POST either way
    const tree = Object.fromEntries(pushedTree().map((e) => [e.path, e]));
    expect(tree["a/manifest.json"]!.content).toBe('{"id":"a"}');
    expect(tree["a/manifest.json"]!.sha).toBeUndefined();
    expect(tree["collection.json"]!.sha).toBe((await localBlobShas(files))["collection.json"]);
  });

  it("a REMOVED exhibit drops out of the pushed tree — a stale exhibit cannot survive republish", async () => {
    const remote = { ...(await remoteMirror()), "gone/manifest.json": "sha-gone", "gone/tiles/0.jpg": "sha-gone-0" };
    stub(withExistingBranch(remote));
    await publishToGitHub({ ...files }, target);
    const paths = pushedTree().map((e) => e.path);
    expect(paths).not.toContain("gone/manifest.json");
    expect(paths).not.toContain("gone/tiles/0.jpg");
    expect(paths.sort()).toEqual(Object.keys(files).sort());
    // No `base_tree`: the tree is complete, so omission IS the deletion. (A `base_tree` design would
    // need `sha: null` entries, and create-tree "Returns an error if you try to delete a file that
    // does not exist" — a wrong delete list would fail the publish outright.)
    const body = JSON.parse(String(calls().find(([u, i]) => String(u).endsWith("/git/trees") && i?.method === "POST")![1]!.body));
    expect("base_tree" in body).toBe(false);
  });

  describe("says that GitHub still has what this update took off the site", () => {
    const page = "a/annotations/history/n1.json";
    const now = { ...files, [page]: { text: '{"items":["v2"]}' }, "a/annotations/history/index.json": { text: "{}" } };
    const marker = (json: object): Route => ({ method: "GET", match: "/git/blobs/marker", json: { content: Buffer.from(JSON.stringify(json)).toString("base64") } });
    const old = marker({ format: "archie-library" }), today = marker({ format: "archie-library", history: "present" });
    const asked = () => calls().filter(([u]) => String(u).includes("/git/blobs/marker")).length;
    // Both ways to GitHub: the browser's own push, and the question that the desktop asks before its push.
    let older = false; // the quiet line
    const both = async (over: Record<string, string>, more: Route[] = [], opts = {}) => {
      const remote = { ...(await localBlobShas(now)), "archie.json": "marker", ...over };
      stub([...more, { method: "GET", match: "/git/trees/gh-pages?recursive=1", json: { truncated: false, tree: Object.entries(remote).map(([path, sha]) => ({ path, type: "blob", sha })) } }, ...withExistingBranch(remote, opts)]);
      const { historyGone, olderFiles } = await publishToGitHub({ ...now }, target);
      older = olderFiles === true;
      if (!("truncated" in opts)) expect(await updateLeavesOnGitHub(target, { [page]: now[page]! }, Object.keys(now))).toEqual({ ...(historyGone ? { historyGone } : {}), ...(olderFiles ? { olderFiles } : {}) });
      return historyGone === true;
    };

    it.each([
      ["the page of a deleted note", { "a/annotations/history/n2.json": "x" }, today],
      ["the history of the sections", { "a/structure/history/s1.json": "x" }, today],
      ["the history of a deleted exhibit", { "gone/annotations/history/n9.json": "x" }, today],
    ] as const)("%s is not in the new site: yes, without a request for it", async (_, over, route) => {
      expect(await both(over, [route])).toBe(true);
      expect(asked()).toBe(0);
    });
    it("a page changed, and an older Archie made the site: yes, once", async () => {
      expect(await both({ [page]: "with-all-versions" }, [old])).toBe(true);
      expect(await both({ [page]: "one-version-of-other-words" }, [today])).toBe(false);
      expect(older).toBe(true);
    });
    it("a photo went, with no note on it: only the quiet line, and nothing is asked", async () => {
      expect(await both({ "a/assets/old.jpg": "x" }, [today])).toBe(false);
      expect([older, asked()]).toEqual([true, 0]);
      expect(await both({ "_viewer/old.js": "x", "a/assets-thumb/old.jpg": "x" }, [today])).toBe(false);
      expect(older).toBe(false);
    });
    it("nothing in the history changed: no, and nothing is asked", async () => {
      expect(await both({ "a/manifest.json": "x", "a/annotations/history/index.json": "x" }, [old])).toBe(false);
      expect(asked()).toBe(0);
    });
    it("the last site cannot be read: yes, because it may be so", async () => {
      expect(await both({ [page]: "x" }, [{ method: "GET", match: "/git/blobs/marker", status: 500, json: {} }])).toBe(true);
    });
    it("a list that GitHub cut: the site itself tells", async () => {
      expect(await both({}, [old], { truncated: true })).toBe(true);
      expect(await both({}, [today], { truncated: true })).toBe(false);
    });
    it("a first publish, or a list that does not come: no, and the desktop's push goes on", async () => {
      for (const status of [404, 500]) {
        stub([{ method: "GET", match: "/git/trees/gh-pages", status, json: {} }]);
        expect(await updateLeavesOnGitHub(target, {}, [])).toEqual({});
      }
    });
  });

  it("a TRUNCATED remote listing re-uploads everything — it must never skip", async () => {
    // The listing carries the CURRENT shas, so a naive reader would skip all three tiles. It is cut,
    // so nothing in it may be read as proof of what the branch does or does not hold.
    stub(withExistingBranch(await remoteMirror(), { truncated: true }));
    await publishToGitHub({ ...files }, target);
    expect(blobPosts()).toHaveLength(3); // all three binaries, as if the branch were fresh
    expect(pushedTree().filter((e) => "content" in e)).toHaveLength(2); // both text pages inline
  });

  it("an UNREADABLE remote listing (500) re-uploads everything and still publishes", async () => {
    stub(withExistingBranch(await remoteMirror(), { treeStatus: 500 }));
    const res = await publishToGitHub({ ...files }, target);
    expect(blobPosts()).toHaveLength(3);
    expect(res.commitUrl).toBe("https://github.com/alice/exhibit/commit/c1"); // the publish is NOT failed by it
  });

  it.each([
    ["listed in full", {}],
    ["too long to list", { truncated: true }],
    ["not listed (500)", { treeStatus: 500 }],
  ])("the author's own web address stays when the branch is %s, and nothing else of theirs does", async (_name, github) => {
    stub(withExistingBranch({ ...(await remoteMirror()), CNAME: "sha-domain", "robots.txt": "sha-robots", "blog/CNAME": "sha-other" }, github));
    await publishToGitHub({ ...files }, target);
    expect(pushedTree().map((e) => e.path).sort()).toEqual([...Object.keys(files), "CNAME"].sort());
    expect(pushedTree().find((e) => e.path === "CNAME")).toEqual({ path: "CNAME", mode: "100644", type: "blob", sha: "sha-domain" });
  });

  it("stops before it writes anything when nothing tells whether there is a web address", async () => {
    stub(withExistingBranch(await remoteMirror(), { treeStatus: 500, topStatus: 500 }));
    await expect(publishToGitHub({ ...files }, target)).rejects.toThrow(/^Nothing was published\..*web address/);
    expect(calls().filter(([, i]) => (i?.method ?? "GET") !== "GET")).toEqual([]);
  });

  it("a FRESH branch (404 on the ref) uploads everything without reading a tree", async () => {
    stub([
      { method: "POST", match: "/git/blobs", json: { sha: "blob1" } },
      { method: "GET", match: "/git/ref/heads/", status: 404 },
      { method: "POST", match: "/git/trees", json: { sha: "tree1" } },
      { method: "POST", match: "/git/commits", json: { sha: "c1", html_url: "https://github.com/alice/exhibit/commit/c1" } },
      { method: "POST", match: "/git/refs", json: {} },
      { method: "GET", match: "/pages", json: { source: { branch: "gh-pages" } } },
    ]);
    await publishToGitHub({ ...files }, target);
    expect(blobPosts()).toHaveLength(3);
    // No GET of a commit or tree was attempted — there is no base commit to read one from. (The stub
    // would have thrown "unmocked GET", so this also proves the sequence, not just the count.)
    expect(calls().some(([u]) => String(u).includes("/git/commits/"))).toBe(false);
  });
});

// A new repository on GitHub has no commit. GitHub then answers 409 to every request about branches and files.
describe("whatPublishRemoves — what goes from the branch, asked before anything is sent", () => {
  const target = { owner: "u", repo: "lib", token: "t" };
  const at = "/repos/u/lib/git/trees/gh-pages";
  afterEach(() => vi.unstubAllGlobals());

  it("names what the new site does not have, and leaves out the site's own files and the web address", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, { ...library, metadata: [{ property: "dcterms:creator", value: "Ada" }] }, () => logA, {
      baseUrl: base, notFoundPage: true, fixity: true, getViewerBundle: async () => new Map([["archie-viewer.js", "/*! Archie reader */"]]),
    });
    const written = Object.fromEntries(Object.entries(await collectFiles(await fs.root())).map(([path, c]) => [path, "text" in c ? c.text : Buffer.from(c.bytes).toString("latin1")]));
    expect([...new Set(Object.keys(written).map((p) => p.split("/")[0]!))].sort()).toEqual([...SITE_ENTRIES, "a"].sort());
    await online({ ...written, CNAME: "x.org", "old-exhibit/index.html": "", "README.md": "" });
    expect(await whatPublishRemoves(target, ["a"])).toEqual({ canBeMore: false, media: 0, entries: [{ name: "README.md", folder: false }, { name: "old-exhibit", folder: true }] });
  });

  /** GitHub with this site on the branch. `asked`: what was asked, in order. */
  async function online(files: Record<string, string>, { listed = (paths: string[]) => paths, refuses = "" } = {}) {
    const all = Object.entries(files), dirs = new Set(all.flatMap(([path]) => path.split("/").slice(0, -1).map((_, i, names) => names.slice(0, i + 1).join("/"))));
    const entry = (path: string) => (dirs.has(path) ? { path, type: "tree", sha: `tree-${path}` } : { path, type: "blob", sha: `blob-${path}`, size: new TextEncoder().encode(files[path]).length });
    const every = [...dirs, ...Object.keys(files)].sort(), asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      const [, what] = url.split("/repos/u/lib/git/");
      asked.push(what!);
      if (what === "trees/gh-pages?recursive=1") { const shown = listed(every); return Response.json({ tree: shown.map(entry), truncated: shown.length < every.length }); }
      if (what === "trees/gh-pages") return Response.json({ tree: every.filter((path) => !path.includes("/")).map(entry), truncated: false });
      const path = what!.replace("blobs/blob-", "");
      if (path === refuses) return Response.json({}, { status: 500 });
      expect((init.headers as Record<string, string>).Accept).toContain("raw");
      return new Response(files[path]);
    }));
    return asked;
  }
  /** A site as this Archie publishes it, with a picture and its original. */
  async function published(over: Partial<Parameters<typeof publishLibrary>[3]> = {}): Promise<Record<string, string>> {
    const fs = new MemoryFilesystem(), [exhibit] = library.exhibits;
    const photo = { ...exhibit!.objects[0]!, source: "/assets/scan é.jpg", originalName: "scan é.jpg" };
    await publishLibrary(fs, { ...library, exhibits: [{ ...exhibit!, objects: [photo] }] }, () => logA, {
      baseUrl: base, getAsset: async () => new Blob(["full"]), getThumbnail: async () => new Blob(["small"]),
      getViewerBundle: async () => new Map([["archie-viewer.js", "/*! Archie reader */"]]), ...over,
    });
    return Object.fromEntries(Object.entries(await collectFiles(await fs.root())).map(([path, c]) => [path, "text" in c ? c.text : Buffer.from(c.bytes).toString("latin1")]));
  }
  const names = async (slugs = ["a"]) => (await whatPublishRemoves(target, slugs)).entries.map((g) => `${g.name}${g.folder ? "/" : ""}`);

  it("names a person's file in the folder of an exhibit, with its path, and none of Archie's own", async () => {
    const site = await published();
    const asked = await online({ ...site, CNAME: "x.org", "a/my photo.txt": "MINE", "a/assets/mine é.jpg": "MINE", "a/canvas/o1/plan.txt": "MINE", "_viewer/mine.js": "MINE", "a/.DS_Store": "", "a/letters/1.txt": "MINE", "a/letters/more/2.txt": "MINE" });
    expect((await names()).sort()).toEqual(["_viewer/mine.js", "a/assets/mine é.jpg", "a/canvas/o1/plan.txt", "a/letters/", "a/my photo.txt"]);
    expect(asked).toEqual(["trees/gh-pages?recursive=1", "blobs/blob-archie.json", "blobs/blob-archie-files.json"]);
    await online(site);
    expect(await names()).toEqual([]);
  });

  it("gives the original photos of an exhibit as one, though Archie put them there, and a person's file beside them by its path", async () => {
    await online({ ...await published({ getOriginal: async () => new Blob(["tif"]) }), "a/assets-original/mine.tif": "MINE" });
    expect(await whatPublishRemoves(target, ["a"])).toEqual({ canBeMore: false, media: 1, entries: [
      { name: "a/assets-original", folder: true, original: true },
      { name: "a/assets-original/mine.tif", folder: false },
    ] });
  });

  describe("a site of an Archie that made no list", () => {
    /** Also when a list is there, but an older Archie wrote the site after it. */
    const old = async (how: string) => {
      const { "archie-files.json": list, ...site } = await published({ getOriginal: async () => new Blob(["tif"]) });
      const marker = JSON.parse(site["archie.json"]!) as object;
      return how === "no list" ? site : { ...site, "archie-files.json": list!, "archie.json": JSON.stringify({ ...marker, generation: "another" }) };
    };
    it.each(["no list", "an old list"])("names only what is in no place of Archie's: %s", async (how) => {
      const asked = await online({ ...await old(how), "a/my-photo.txt": "MINE", "a/assets/perhaps-mine.jpg": "?" });
      expect(await names()).toEqual(["a/assets-original/", "a/my-photo.txt"]);
      expect((await whatPublishRemoves(target, ["a"])).canBeMore).toBe(true);
      expect(asked).toHaveLength(how === "no list" ? 2 : 6); // asked twice
    });
    it("does not say that nothing goes when it cannot know that", async () => {
      const { "a/assets-original/scan é.jpg": _, ...site } = await old("no list");
      await online(site);
      await expect(names()).rejects.toThrow(/can't tell/);
    });
  });

  it("a listing that GitHub cut still gives the whole top of the branch", async () => {
    const asked = await online({ ...await published(), "a/my-photo.txt": "MINE", "z.txt": "MINE" }, { listed: (paths) => paths.filter((p) => p !== "z.txt") });
    expect(await names()).toEqual(["z.txt", "a/my-photo.txt"]);
    expect(asked[1]).toBe("trees/gh-pages");
    expect((await whatPublishRemoves(target, ["a"])).canBeMore).toBe(true);
    await online(await published(), { listed: (paths) => paths.slice(0, -1) });
    await expect(names()).rejects.toThrow(/can't tell/);
  });

  it("counts the pictures of the exhibits that stay, and says no number when GitHub cut the list", async () => {
    const site = { ...await published({ getOriginal: async () => new Blob(["tif"]) }), "a/assets-thumb/scan é.jpg": "", "a/assets/film.mp4": "", "gone/assets/x.jpg": "", "_viewer/mine.png": "" };
    await online(site);
    expect((await whatPublishRemoves(target, ["a"])).media).toBe(3); // the picture, its thumbnail and the film
    await online({ ...site, "z.txt": "MINE" }, { listed: (paths) => paths.slice(0, -1) });
    expect(await whatPublishRemoves(target, ["a"])).not.toHaveProperty("media");
  });

  it("throws when the list of Archie's files cannot be read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await online({ ...await published(), "a/my-photo.txt": "MINE" }, { refuses: "archie-files.json" });
    await expect(names()).rejects.toThrow(GitHubPublishError);
  });

  it.each([404, 409])("has nothing to name when GitHub answers %i", async (status) => {
    stub([{ match: at, status }]);
    expect(await whatPublishRemoves(target, ["a"])).toEqual({ entries: [], canBeMore: false, media: 0 });
  });

  it.each([{ status: 401 }, { status: 500 }, { json: { tree: [], truncated: true } }, { json: {} }])("throws when it could not look: %j", async (answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    stub([{ match: at, ...answer }]);
    await expect(whatPublishRemoves(target, ["a"])).rejects.toThrow(GitHubPublishError);
  });
});

describe("publishToGitHub — a repository with nothing in it", () => {
  afterEach(() => vi.unstubAllGlobals());

  /** A GitHub that answers 409 until a file is put in the repository. */
  function newRepo({ branches = [] as unknown, listing = 200, put = 201, defaultBranch = "main" } = {}) {
    const calls: { call: string; body: any }[] = [];
    let begun = false;
    const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const path = url.split("/repos/alice/exhibit")[1]!, call = `${init.method ?? "GET"} ${path}`;
      calls.push({ call, body: init.body && JSON.parse(String(init.body)) });
      if (call.startsWith("GET /branches")) return json(listing, branches);
      if (call === "PUT /contents/README.md") { begun = put === 201; return json(put, {}); }
      if (path.startsWith("/git/") && !begun) return json(409, { message: "Git Repository is empty." });
      if (call.startsWith("GET /git/ref/heads/")) return call.endsWith(`/${defaultBranch}`) ? json(200, { object: { sha: "first" } }) : json(404, {});
      if (call.startsWith("GET /git/commits/")) return json(200, { tree: { sha: "t0" } });
      if (call.startsWith("GET /git/trees/")) return json(200, { tree: [], truncated: false });
      if (call === "GET /pages") return json(404, {});
      return json(201, { sha: "c1", html_url: "commit" });
    });
    return calls;
  }
  const publish = (branch?: string) => publishToGitHub({ "index.json": { text: "{}" } }, { owner: "alice", repo: "exhibit", token: "t", ...(branch ? { branch } : {}) });
  const writes = (calls: { call: string }[]) => calls.map((c) => c.call).filter((c) => !c.startsWith("GET"));

  it("starts the repository with one file, then publishes", async () => {
    const calls = newRepo();
    await expect(publish()).resolves.toMatchObject({ commitUrl: "commit", pagesEnabled: true });
    expect(writes(calls)).toEqual(["PUT /contents/README.md", "POST /git/trees", "POST /git/commits", "POST /git/refs", "POST /pages"]);
    const { body } = calls.find((c) => c.call.startsWith("PUT"))!;
    expect(body).not.toHaveProperty("sha"); // with a sha GitHub replaces a file that is there
    expect(atob(body.content)).toContain("Archie");
  });

  it("builds on the first commit when it publishes to the branch that the file started", async () => {
    const calls = newRepo();
    await publish("main");
    expect(calls.find((c) => c.call === "POST /git/commits")!.body.parents).toEqual(["first"]);
  });

  it.each([
    ["has a branch", { branches: [{ name: "main" }] }],
    ["cannot be read", { listing: 500 }],
    ["gives an unexpected answer", { branches: { message: "?" } }],
  ])("writes nothing to a repository that %s, and says what to do", async (_name, github) => {
    const calls = newRepo(github);
    await expect(publish()).rejects.toThrow(/isn't ready.*README/);
    expect(writes(calls)).toEqual([]);
  });

  it("says what to do when GitHub does not take the first file", async () => {
    const calls = newRepo({ put: 409 });
    await expect(publish()).rejects.toThrow(/isn't ready.*README/);
    expect(writes(calls)).toEqual(["PUT /contents/README.md"]);
  });

  it("names the token when it may not write", async () => {
    newRepo({ put: 403 });
    await expect(publish()).rejects.toThrow(/token/);
  });
});

describe("publishToGitHub — another publish to the same branch at the same time", () => {
  afterEach(() => vi.unstubAllGlobals());

  const target = { owner: "alice", repo: "exhibit", token: "github_pat_x" };
  const publish = (text: string) => publishToGitHub({ "index.json": { text } }, target);

  /** A GitHub that keeps commits and one branch, and refuses what GitHub refuses. Like a browser, it
   *  answers a repeated GET from its cache unless the request opts out (GitHub sends max-age=60). */
  function fakeGitHub(tip?: string, opts: { refuseEveryUpdate?: boolean } = {}) {
    const parents = new Map<string, string[]>(tip ? [[tip, []]] : []);
    const cached = new Map<string, () => Response>();
    const state = { tip };
    const history = (): string[] => {
      const seen: string[] = [];
      for (let c = state.tip; c; c = parents.get(c)?.[0]) seen.push(c);
      return seen;
    };
    const respond = (status: number, json: unknown) => () => new Response(JSON.stringify(json), { status });
    const answer = (path: string, method: string, body: { sha: string; force?: boolean; parents?: string[] }): (() => Response) => {
      if (method === "GET" && path.startsWith("/git/ref/")) return state.tip ? respond(200, { object: { sha: state.tip } }) : respond(404, {});
      if (method === "GET" && path.startsWith("/git/commits/")) return respond(200, { tree: { sha: "tree" } });
      if (method === "GET" && path.startsWith("/git/trees/")) return respond(200, { tree: [], truncated: false });
      if (method === "GET" && path === "/pages") return respond(200, { source: { branch: "gh-pages" } });
      if (method === "POST" && path === "/git/trees") return respond(201, { sha: "tree" });
      if (method === "POST" && path === "/git/commits") {
        const sha = `commit-${parents.size}`;
        parents.set(sha, body.parents ?? []);
        return respond(201, { sha, html_url: sha });
      }
      const allowed = method === "POST" ? !state.tip : body.force || parents.get(body.sha)?.includes(state.tip!);
      if (opts.refuseEveryUpdate || !allowed) return respond(422, { message: "Refused" });
      state.tip = body.sha;
      return respond(200, {});
    };
    vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
      const path = url.split("/repos/alice/exhibit")[1]!;
      const method = init.method ?? "GET";
      if (method !== "GET") return answer(path, method, JSON.parse(String(init.body)))();
      const hit = init.cache === "no-store" ? undefined : cached.get(path);
      const res = hit ?? answer(path, method, { sha: "" });
      cached.set(path, res);
      return res();
    });
    return { state, history };
  }

  it.each([["an existing site", "old-publish"], ["a first publish", undefined]])(
    "%s: one lands, the other is told, and publishing again keeps both in the history",
    async (_case, tip) => {
      const github = fakeGitHub(tip);
      const results = await Promise.allSettled([publish("one"), publish("two")]);
      const landed = results.flatMap((r) => (r.status === "fulfilled" ? [r.value.commitUrl] : []));
      const refused = results.flatMap((r) => (r.status === "rejected" ? [r.reason as unknown] : []));
      expect(landed).toHaveLength(1);
      expect(refused).toEqual([expect.any(SiteChangedError)]);
      expect((refused[0] as Error).message).toBe("The site changed while you were publishing. Publishing again will replace that version.");
      expect(github.state.tip).toBe(landed[0]);

      const again = await publish("two");
      expect(github.history()).toEqual([again.commitUrl, landed[0], ...(tip ? [tip] : [])]);
    },
  );

  it("a refusal while the branch has not moved keeps the general message", async () => {
    fakeGitHub("old-publish", { refuseEveryUpdate: true });
    const error = await publish("one").catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(SiteChangedError);
    expect((error as Error).message).toMatch(/^Couldn't publish while updating the published branch\./);
  });

  it("publishes onto a branch that was rewritten by hand since the last publish", async () => {
    const github = fakeGitHub("old-publish");
    await publish("one");
    github.state.tip = "rewritten-by-hand";
    const res = await publish("two");
    expect(github.history()).toEqual([res.commitUrl, "rewritten-by-hand"]);
  });
});

describe("ensureRepo — create the target repo (creation only, never mutate an existing one)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("201 → 'created', POSTs /user/repos with {name, private:false} and NO auto_init", async () => {
    stub([{ method: "POST", match: "/user/repos", status: 201, json: { id: 1 } }]);
    const result = await ensureRepo("alice", "my-exhibit", "github_pat_x");
    expect(result).toBe("created");
    const calls = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls;
    const [url, init] = calls[0]!;
    expect(String(url)).toBe("https://api.github.com/user/repos");
    expect((init?.method ?? "GET").toUpperCase()).toBe("POST");
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({ name: "my-exhibit", private: false });
    expect("auto_init" in body).toBe(false);
  });

  it("422 (name already exists) → 'exists', does not throw or mutate", async () => {
    stub([{ method: "POST", match: "/user/repos", status: 422, json: { message: "name already exists on this account" } }]);
    expect(await ensureRepo("alice", "my-exhibit", "github_pat_x")).toBe("exists");
  });

  it("any other status (403 no repo scope) throws a mapped GitHubPublishError", async () => {
    stub([{ method: "POST", match: "/user/repos", status: 403, json: { message: "Forbidden" } }]);
    await expect(ensureRepo("alice", "my-exhibit", "github_pat_x")).rejects.toBeInstanceOf(GitHubPublishError);
  });
});

describe("enablePagesFor — failures after a successful push remain manual setup results", () => {
  afterEach(() => vi.unstubAllGlobals());
  it.each(["lookup", "creation", "response"])("does not throw on a %s failure", async (phase) => {
    const fetcher = vi.fn();
    if (phase === "creation") fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }));
    if (phase === "response") fetcher.mockResolvedValueOnce(new Response("{broken", { status: 200 }));
    fetcher.mockRejectedValue(new TypeError("network unavailable"));
    vi.stubGlobal("fetch", fetcher);
    await expect(enablePagesFor("alice", "exhibit", "token")).resolves.toBe(false);
  });
  it("does not create Pages after an inaccessible configuration lookup", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(null, { status: 403 }));
    vi.stubGlobal("fetch", fetcher);
    await expect(enablePagesFor("alice", "exhibit", "token")).resolves.toBe(false);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
