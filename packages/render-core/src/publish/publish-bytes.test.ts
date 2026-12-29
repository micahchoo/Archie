// What GitHub gets, byte for byte, from `collectFiles` to the finished tree, against a GitHub that keeps what is sent.
import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import { seedWritableFs } from "../fs/conformance.js";
import { collectFiles } from "./snapshot.js";
import { publishToGitHub } from "./ghpages.js";

const ofText = (text: string) => [...new TextEncoder().encode(text)];
const TEXT = {
  "bom.json": [0xef, 0xbb, 0xbf, 0x7b, 0x7d],
  "line-ends.txt": ofText("a\r\n"),
  "empty.txt": [],
  "page.html": ofText("é😀"),
};
/** Sent one by one: git-trees takes only UTF-8 inline. */
const BYTES = {
  "bad-utf8.json": [0x7b, 0xff, 0xfe, 0x7d],
  "latin-1.txt": [0x63, 0x61, 0x66, 0xe9],
  "zero.txt": [0x61, 0, 0x62],
  "half-a-pair.bin": [0xed, 0xa0, 0x80],
  "empty.png": [],
  "text-inside.png": ofText("{}"),
  "large.jpg": Array.from({ length: 600_001 }, (_, i) => (i * 7919) % 256), // more than one step of toBase64
};
const SITE: Record<string, number[]> = { ...TEXT, ...BYTES };

/** Git's own name for a file: the hash of a header and its bytes. */
const gitSha = (bytes: Uint8Array) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");

/** A GitHub that keeps blobs, one tree and one branch. `cut`: its listing of the tree is not complete. */
function gitHub({ cut = false } = {}) {
  const blobs = new Map<string, Buffer>(), state = { uploads: 0, failAfter: Infinity };
  let tree: { path: string; type: "blob"; sha: string }[] = [], tip = "";
  const keep = (bytes: Buffer) => { const sha = gitSha(bytes); blobs.set(sha, bytes); return sha; };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = url.split("/repos/o/r")[1]!, body = init.body ? JSON.parse(String(init.body)) : null;
    if (path.startsWith("/git/ref/")) return tip ? Response.json({ object: { sha: tip } }) : Response.json({}, { status: 404 });
    if (path.startsWith("/git/commits/")) return Response.json({ tree: { sha: "tree" } });
    if (path.startsWith("/git/trees/")) {
      const partly = cut && path.includes("recursive"); // the top folder alone is always complete
      return Response.json({ tree: partly ? tree.slice(0, 2) : tree, truncated: partly });
    }
    if (path === "/git/blobs") {
      if (state.uploads === state.failAfter) { state.failAfter = Infinity; return Response.json({}, { status: 500 }); }
      state.uploads++;
      expect(body.encoding).toBe("base64");
      return Response.json({ sha: keep(Buffer.from(body.content, "base64")) }, { status: 201 });
    }
    if (path === "/git/trees") {
      tree = body.tree.map((e: { path: string; content?: string; sha?: string }) => ({ path: e.path, type: "blob", sha: e.sha ?? keep(Buffer.from(e.content!)) }));
      return Response.json({ sha: "tree" }, { status: 201 });
    }
    if (path === "/git/commits") return Response.json({ sha: "commit", html_url: "" }, { status: 201 });
    if (path.startsWith("/git/refs")) { tip = "commit"; return Response.json({}); }
    return Response.json({ source: { branch: "gh-pages" } });
  });
  const stored = () => Object.fromEntries(tree.map((e) => [e.path, [...blobs.get(e.sha)!]]));
  return { state, stored };
}

describe("publishToGitHub — the bytes that arrive", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const target = { owner: "o", repo: "r", token: "t" };
  async function site() {
    const fs = new MemoryFilesystem();
    await seedWritableFs(fs, Object.fromEntries(Object.entries(SITE).map(([name, bytes]) => [name, new Uint8Array(bytes)])));
    return async () => collectFiles(await fs.root());
  }

  it("every kind of file arrives as it is, and a second publish uploads nothing and makes no base64", async () => {
    const github = gitHub(), read = await site(), base64 = vi.spyOn(globalThis, "btoa");
    await publishToGitHub(await read(), target);
    expect(github.stored()).toEqual(SITE);
    expect(github.state.uploads).toBe(Object.keys(BYTES).length);
    expect(base64).toHaveBeenCalledTimes(Object.keys(BYTES).length); // one for each upload: the count below sees them

    base64.mockClear();
    await publishToGitHub(await read(), target);
    expect(github.state.uploads).toBe(Object.keys(BYTES).length);
    expect(base64).not.toHaveBeenCalled();
    expect(github.stored()).toEqual(SITE);
  });

  it("the same files can be sent again after an upload that failed", async () => {
    const github = gitHub(), files = await (await site())();
    vi.spyOn(console, "error").mockImplementation(() => {});
    github.state.failAfter = 2;
    await expect(publishToGitHub(files, target)).rejects.toThrow(/uploading an image/);
    await publishToGitHub(files, target);
    expect(github.stored()).toEqual(SITE);
  });

  it("a listing that GitHub cut short proves nothing, so each of these files is sent again", async () => {
    const github = gitHub({ cut: true }), read = await site();
    await publishToGitHub(await read(), target);
    await publishToGitHub(await read(), target);
    expect(github.state.uploads).toBe(2 * Object.keys(BYTES).length);
    expect(github.stored()).toEqual(SITE);
  });
});
