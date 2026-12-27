// What <archie-viewer> does when its page changes `src` or `target` after a library is open. Driven
// through the public attributes, over a published tree behind a counted `fetch`. The rest of the
// element's contract is in element.test.ts.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { asExhibitId, asLibraryId, asObjectId, publishLibrary, ZipFilesystem, type FsDirectory } from "@render/core";
import { ArchieViewerElement, defineArchieViewer } from "./element.js";

beforeAll(() => defineArchieViewer());
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren(); });

const wait = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 5 });

async function publish(title: string, slug: string, mediaType: "image" | "sound" = "image"): Promise<ZipFilesystem> {
  const fs = new ZipFilesystem();
  await publishLibrary(fs, {
    id: asLibraryId("L"),
    title,
    exhibits: [{
      id: asExhibitId("e1"), slug, title: `${title} exhibit`,
      objects: [{ id: asObjectId("o1"), source: "https://example.org/iiif/o1/info.json", label: "Plate I", mediaType }],
    }],
  }, () => [], { baseUrl: "https://u.gh.io/lib/" });
  return fs;
}

async function read(fs: ZipFilesystem, path: string): Promise<Uint8Array | null> {
  const parts = path.split("/");
  const name = parts.pop()!;
  try {
    let dir: FsDirectory = await fs.root();
    for (const part of parts) dir = await dir.getDirectory(part);
    return new Uint8Array(await (await dir.getFile(name)).readable());
  } catch {
    return null;
  }
}

/** Serve each tree at `https://host/<name>/`, and answer 503 for a path that ends in `broken`. Returns every
 *  address the element asked for. */
function serve(trees: Record<string, ZipFilesystem>, broken?: string): string[] {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    asked.push(url.href);
    if (broken && url.pathname.endsWith(broken)) return new Response("busy", { status: 503 });
    const [name, ...rest] = url.pathname.slice(1).split("/");
    const tree = trees[name!];
    const bytes = tree ? await read(tree, rest.join("/")) : null;
    return bytes ? new Response(new Blob([bytes as BlobPart])) : new Response("not found", { status: 404 });
  });
  return asked;
}

function embed(attributes: Record<string, string>) {
  const el = document.createElement("archie-viewer") as ArchieViewerElement;
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  document.body.append(el);
  return { el, find: (selector: string) => el.shadowRoot!.querySelector(selector) };
}

describe("changing `src`", () => {
  it("replaces the open library with the new one", async () => {
    serve({ a: await publish("Library A", "alpha"), b: await publish("Library B", "beta") });
    const { el, find } = embed({ src: "https://host/a/" });
    await wait(() => expect(find('[data-slug="alpha"]')).not.toBeNull());
    expect(find(".intro h1")?.textContent).toBe("Library A");

    el.setAttribute("src", "https://host/b/");
    await wait(() => expect(find('[data-slug="beta"]')).not.toBeNull());
    expect(find(".intro h1")?.textContent).toBe("Library B");
    expect(find('[data-slug="alpha"]')).toBeNull();
  });
});

describe("changing `target`", () => {
  it("goes from an object to its exhibit's grid without asking for the library again", async () => {
    const asked = serve({ a: await publish("Library A", "alpha") });
    const { el, find } = embed({ src: "https://host/a/", target: "#/alpha/o/o1" });
    // With no WebGL here the image mount can end in a notice, which also counts as the object being open.
    // The first notice, "Opening…", does not: the library is still loading then.
    await wait(() => expect(find(".archie-note-card, .notice")?.textContent ?? "Opening…").not.toBe("Opening…"));
    expect(find('[data-obj="o1"]')).toBeNull();
    const listing = () => asked.filter((url) => url.endsWith("/exhibits.json")).length;
    expect(listing()).toBe(1);

    el.setAttribute("target", "#/alpha");
    await wait(() => expect(find('[data-obj="o1"]')).not.toBeNull());
    expect(listing()).toBe(1);
  });
});

describe("a broken embed says so to the visitor, and gives the reason in the console", () => {
  const said = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.flat().map(String).join(" ");

  it.each([
    ["the server cannot be reached", "https://host/a/", () => Promise.reject(new TypeError("Failed to fetch")), "Failed to fetch"],
    ["the file is gone", "https://host/a.archie.zip", async () => new Response("no", { status: 404 }), "HTTP 404"],
    ["the address gives a web page", "https://host/a.archie.zip", async () => new Response("<!doctype html>"), "invalid zip data"],
  ])("when %s", async (_when, src, fetch, reason) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", fetch);
    const { el, find } = embed({ src });
    await wait(() => expect(find('[role="alert"]')).not.toBeNull());
    expect(find('[role="alert"]')?.textContent).toBe("This library can’t be shown right now.");
    // A visitor has no library file to give, so the notice stands in place of the drop zone.
    expect(find('[data-act="pick"]')).toBeNull();
    expect(said(error)).toContain(src);
    expect(said(error)).toContain(reason);

    // The notice is not the end: a good address still opens.
    serve({ b: await publish("Library B", "beta") });
    el.setAttribute("src", "https://host/b/");
    await wait(() => expect(find('[data-slug="beta"]')).not.toBeNull());
  });

  it("when some notes did not load, on the exhibit and on an open object", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    serve({ a: await publish("Library A", "alpha") }, "/readings.json");
    const { el, find } = embed({ src: "https://host/a/", target: "#/alpha" });
    await wait(() => expect(find('[data-obj="o1"]')).not.toBeNull());
    const notice = () => find('[role="status"]')?.textContent;
    expect(notice()).toBe("Some notes couldn’t load — showing what’s available.");
    expect(said(warn)).toContain("alpha/readings.json");

    el.setAttribute("target", "#/alpha/o/o1");
    await wait(() => expect(find(".archie-note-card, .reader .notice")).not.toBeNull());
    expect(notice()).toBe("Some notes couldn’t load — showing what’s available.");
  });

  it("when one exhibit cannot be read", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    serve({ a: await publish("Library A", "alpha") }, "/alpha/manifest.json");
    const { find } = embed({ src: "https://host/a/", target: "#/alpha" });
    await wait(() => expect(find(".err")?.textContent).toBe("This exhibit can’t be shown right now."));
    expect(said(error)).toContain("alpha/manifest.json");
    expect(said(error)).toContain("503");
  });

  it("when an image cannot be shown", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    serve({ a: await publish("Library A", "alpha") }); // no info.json is served for the object
    const { find } = embed({ src: "https://host/a/", target: "#/alpha/o/o1" });
    await wait(() => expect(find(".reader-surface .notice")).not.toBeNull());
    expect(find('[role="status"]')).toBeNull(); // every note loaded
    expect(said(error)).toContain("couldn't show \"Plate I\"");
  });

  it("when a recording cannot be played", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    serve({ a: await publish("Library A", "alpha", "sound") });
    const { find } = embed({ src: "https://host/a/", target: "#/alpha/o/o1" });
    await wait(() => expect(find("audio")).not.toBeNull());
    find("audio")!.dispatchEvent(new Event("error"));
    expect(find(".av-failed")?.textContent).toContain("couldn't be loaded");
    expect(said(error)).toContain("couldn't play \"Plate I\"");
  });
});

describe("opening a file that is not a library", () => {
  it("shows the error, also when a good library was open before it", async () => {
    const { el, find } = embed({});
    await el.openLibraryFs(await publish("Library A", "alpha"));
    await wait(() => expect(find('[data-slug="alpha"]')).not.toBeNull());

    await el.openFile(new Blob([new Uint8Array([1, 2, 3])]));
    expect(find(".err")?.textContent).not.toBe("");
    expect(find(".err")).not.toBeNull();
    expect(find('[data-slug="alpha"]')).toBeNull();
  });
});
