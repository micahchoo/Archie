// What a person reads when a publish to GitHub loses its connection, meets GitHub's limit, or has a token without access.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ensureRepo, GitHubPublishError, publishToGitHub } from "./ghpages.js";

const LOST = "Nothing was published. The connection to GitHub was lost. Check your internet connection, then publish again.";
const LOST_AT_THE_END = "The connection to GitHub was lost at the last step, so Archie can't tell if your site is updated. Publish again: that is safe.";
const LIMIT = "Nothing was published. GitHub takes only a limited number of files in a short time, and this library has more. Wait an hour and try once more. If it stops again, use Archie for desktop: it sends all files at once.";
const NO_ACCESS = "Couldn't publish: the token doesn't have access. Check that it has Contents and Pages write access, then try again.";
const UPLOAD = "POST /git/blobs";

/** The waits, in ms. None is real. */
let waits: (number | undefined)[] = [];
beforeEach(() => {
  waits = [];
  vi.stubGlobal("setTimeout", (go: () => void, ms?: number) => { waits.push(ms); queueMicrotask(go); });
  vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

type Answer = Response | "lost" | "half" | undefined;
/** Publish two pictures and a page. `plan` answers the n-th request of its kind, or leaves it to a GitHub where all is
 *  well. "lost": no answer. "half": the answer breaks off. `online`: the branch is there. */
async function publish(plan: (what: string, n: number) => Answer, online = false) {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const what = `${init.method ?? "GET"} ${url.split("/repos/o/r")[1]!.replace(/\?.*/, "")}`;
    asked.push(what);
    const answer = plan(what, asked.filter((a) => a === what).length);
    if (answer === "lost") throw new TypeError("Failed to fetch");
    if (answer === "half") return new Response(new ReadableStream({ start: (c) => c.error(new TypeError("network error")) }), { status: 201 });
    if (answer) return answer;
    if (what.startsWith("GET /git/ref/")) return online ? Response.json({ object: { sha: "tip" } }) : Response.json({}, { status: 404 });
    if (what.startsWith("GET /git/commits/")) return Response.json({ tree: { sha: "old" } });
    if (what.startsWith("GET /git/trees/")) return Response.json({ tree: [], truncated: false });
    if (what === "GET /pages") return Response.json({ source: { branch: "gh-pages" } });
    return Response.json({ sha: "s", html_url: "x" }, { status: 201 });
  });
  const files = { "a.jpg": { bytes: new Uint8Array([1, 2]) }, "b.jpg": { bytes: new Uint8Array([3]) }, "index.html": { text: "x" } };
  const end = publishToGitHub(files, { owner: "o", repo: "r", token: "t" }).then(() => "published", (e: unknown) => {
    expect(e).toBeInstanceOf(GitHubPublishError);
    return (e as Error).message;
  });
  const said = await end;
  await new Promise((r) => setImmediate(r)); // another file can ask once more after the end
  return { said, asked, uploads: asked.filter((a) => a === UPLOAD).length };
}
const refused = (status: number, message = "", headers: Record<string, string> = {}) => Response.json({ message }, { status, headers });

it.each(["lost", "half"] as const)("a file whose answer is %s is sent once more, and the person sees nothing of it", async (answer) => {
  expect(await publish((what, n) => (what === UPLOAD && n === 1 ? answer : undefined))).toMatchObject({ said: "published", uploads: 3 });
  expect(waits).toEqual([1000]);
});

it("a file that gets no answer twice ends the publish, and the branch is not touched", async () => {
  const { said, asked, uploads } = await publish((what) => (what === UPLOAD ? "lost" : undefined));
  expect(said).toBe(LOST);
  expect(uploads).toBe(4); // two files, twice each
  expect(asked.some((a) => /trees|refs/.test(a))).toBe(false);
});

it.each(["GET /git/ref/heads/gh-pages", "POST /git/trees", "POST /git/commits"])("%s without an answer is asked once, and says that nothing was published", async (step) => {
  const { said, asked } = await publish((what) => (what === step ? "lost" : undefined));
  expect(said).toBe(LOST);
  expect(asked.filter((a) => a === step)).toHaveLength(1);
});

it.each(["GET /branches", "PUT /contents/README.md"])("in an empty repository, %s without an answer says the same", async (step) => {
  const { said } = await publish((what) => (what === step ? "lost" : what.startsWith("GET /git/ref/") ? refused(409) : what === "GET /branches" ? Response.json([]) : undefined));
  expect(said).toBe(LOST);
});

it.each([["POST /git/refs", false], ["PATCH /git/refs/heads/gh-pages", true]] as const)("%s without an answer does not say that nothing was published", async (step, online) => {
  expect((await publish((what) => (what === step ? "lost" : undefined), online)).said).toBe(LOST_AT_THE_END);
});

it.each([
  ["429", () => refused(429)],
  ["403 with Retry-After", () => refused(403, "", { "retry-after": "60" })],
  ["403 with nothing remaining", () => refused(403, "", { "x-ratelimit-remaining": "0" })],
  ["403 with GitHub's words", () => refused(403, "You have exceeded a secondary rate limit.")],
])("GitHub's limit (%s) is said as a limit, and the file is not sent again", async (_name, answer) => {
  expect(await publish((what) => (what === UPLOAD ? answer() : undefined))).toMatchObject({ said: LIMIT, uploads: 2 });
});

it.each([UPLOAD, "POST /git/refs"])("a token without access is said as that (%s)", async (step) => {
  const { said } = await publish((what) => (what === step ? refused(403, "Resource not accessible by personal access token", { "x-ratelimit-remaining": "4990" }) : undefined));
  expect(said).toBe(NO_ACCESS);
});

it("the limit at the branch, or when the desktop app makes a repository, does not speak of files or of the desktop app", async () => {
  const words = /^Couldn't publish: GitHub takes only a limited number of requests in a short time\. Wait an hour and try once more\.$/;
  expect((await publish((what) => (what === "POST /git/refs" ? refused(429) : undefined))).said).toMatch(words);
  vi.stubGlobal("fetch", async () => refused(403, "API rate limit exceeded"));
  await expect(ensureRepo("o", "r", "t")).rejects.toThrow(words);
});

it("a fault of our own is not told as a lost connection", async () => {
  await expect(publishToGitHub(null as never, { owner: "o", repo: "r", token: "t" })).rejects.toThrow(TypeError);
});
