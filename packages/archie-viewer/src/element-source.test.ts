// What <archie-viewer> does when its page changes `src` or `target` after a library is open. Driven
// through the public attributes, over a published tree behind a counted `fetch`. The rest of the
// element's contract is in element.test.ts.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { asExhibitId, asLibraryId, asObjectId, publishLibrary, ZipFilesystem, type FsDirectory } from "@render/core";
import { ArchieViewerElement, defineArchieViewer } from "./element.js";

beforeAll(() => defineArchieViewer());
afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

const wait = (check: () => void) => vi.waitFor(check, { timeout: 4000, interval: 5 });

async function publish(title: string, slug: string): Promise<ZipFilesystem> {
  const fs = new ZipFilesystem();
  await publishLibrary(fs, {
    id: asLibraryId("L"),
    title,
    exhibits: [{
      id: asExhibitId("e1"), slug, title: `${title} exhibit`,
      objects: [{ id: asObjectId("o1"), source: "https://example.org/iiif/o1/info.json", label: "Plate I" }],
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

/** Serve each tree at `https://host/<name>/`. Returns every address the element asked for. */
function serve(trees: Record<string, ZipFilesystem>): string[] {
  const asked: string[] = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    asked.push(url.href);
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
