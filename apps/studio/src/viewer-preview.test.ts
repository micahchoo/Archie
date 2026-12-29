// previewTree — the tree Studio hands <archie-viewer> for an in-Studio preview (archie-ux Q-6).
//
// Two things are under test, and only the second is obvious:
//   1. The tree is a REAL published tree — same publishLibrary projection the deploy pushes, so a
//      preview is evidence about what readers get rather than a second rendering path.
//   2. It is NOT the eager-zip path. The LARGE-MEDIA note in publish-flows.svelte.ts records that materializing the zip
//      builds a second full copy (peak ≈2×) and OOMs a tab on large libraries. Preview must never
//      pay that, so the assertion is structural (not a ZipFilesystem), not a comment.
//
// The strongest assertion here is the marker check: previewTree's output is fed straight into the
// element's openLibraryFs, which calls validateArchieMarker. Asserting it passes proves the two
// halves actually compose, rather than each being green in isolation.
import { beforeEach, describe, it, expect, vi } from "vitest";
import {
  ZipFilesystem,
  collectFiles,
  loadPortableExhibit,
  validateArchieMarker,
  SCHEMA_VERSION,
  asExhibitId,
  asLibraryId,
  asObjectId,
  type Library,
} from "@render/core";
import { createPublishFlows } from "./publish-flows.svelte.js";
import { publishDeps } from "./fake-publish-deps.js";

const { reads } = vi.hoisted(() => ({ reads: [] as string[] }));
vi.mock("./store.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./store.js")>()),
  openExhibitStructureDirIfExists: async () => null, // structure persistence not under test (no OPFS)
  storedThumbNames: async () => new Set(),
  readOriginalBlob: async () => null,
  readAssetBlob: async (slug: string, name: string) => {
    const file = new Blob([`bytes of ${slug}/${name}`]), arrayBuffer = file.arrayBuffer.bind(file), slice = file.slice.bind(file);
    return Object.assign(file, { arrayBuffer: () => { reads.push(`${slug}/${name}`); return arrayBuffer(); }, slice: (...a: [number, number]) => { reads.push(`${slug}/${name}`); return slice(...a); } });
  },
}));

const library: Library = {
  id: asLibraryId("lib"),
  title: "Preview Library",
  exhibits: [
    { id: asExhibitId("herbal"), slug: "herbal", title: "Herbal", objects: [{ id: asObjectId("o1"), source: "https://img/h1.jpg", label: "h1", width: 10, height: 10 }] },
    { id: asExhibitId("recipes"), slug: "recipes", title: "Recipes", objects: [{ id: asObjectId("o2"), source: "https://img/r1.jpg", label: "r1", width: 10, height: 10 }] },
  ],
};
const deps = () => publishDeps(() => library, { publishBase: () => "https://u.gh.io/lib/" });

describe("previewTree — the in-Studio preview source", () => {
  it("projects the whole published tree, marker included", async () => {
    const { fs } = await createPublishFlows(deps()).previewTree();
    const paths = Object.keys(await collectFiles(await fs.root()));
    expect(paths).toContain("archie.json"); // the ADR-0020 marker the element's door validates
    expect(paths).toContain("exhibits.json"); // the gallery index openFilesystem reads first
    expect(paths).toContain("herbal/manifest.json");
    expect(paths).toContain("recipes/manifest.json");
  });

  it("the tree PASSES the same marker gate the element applies (the two halves compose)", async () => {
    const { fs } = await createPublishFlows(deps()).previewTree();
    // Archie-69f9: the gate now RETURNS the schema version to migrate FROM (was void). A freshly
    // published preview tree is at the current version, so nothing migrates.
    await expect(validateArchieMarker(fs)).resolves.toBe(SCHEMA_VERSION);
  });

  it("does NOT take the eager-zip path — no second full copy for a preview", async () => {
    const { fs } = await createPublishFlows(deps()).previewTree();
    // A ZipFilesystem here would mean preview inherited the eager path's ~2× memory peak and its
    // EAGER_ZIP_CEILING_BYTES abort — neither of which a preview has any reason to pay.
    expect(fs).not.toBeInstanceOf(ZipFilesystem);
  });

  it("names no file on the site that is online now, so a missing image cannot load from there", async () => {
    const { fs } = await createPublishFlows(deps()).previewTree();
    const files = await collectFiles(await fs.root());
    const text = Object.values(files).flatMap((f) => ("text" in f ? [f.text] : [])).join("\n");
    expect(text).not.toContain("u.gh.io");
  });
});

describe("the media of a preview", () => {
  // 100 exhibits with 2,000 items took 21 to 48 seconds, for a look at one of them.
  const stored: Library = { ...library, exhibits: library.exhibits.map((e) => ({ ...e, objects: [{ ...e.objects[0]!, source: `/assets/${e.slug}.png` }] })) };
  beforeEach(() => { reads.length = 0; });
  const slugsRead = () => [...new Set(reads.map((file) => file.split("/")[0]))];
  it.each(["archival", "web"] as const)("of an exhibit that is not open are not read, until the reader goes there, at %s quality", async (tier) => {
    const flows = createPublishFlows(publishDeps(() => stored));
    flows.setTier(tier);
    const { fs } = await flows.previewTree("herbal");
    const other = stored.exhibits.find((e) => e.slug !== "herbal")!.slug;
    expect(slugsRead()).not.toContain(other);
    for (const slug of ["herbal", other]) {
      reads.length = 0;
      const { objects } = (await loadPortableExhibit(fs, slug)).exhibit;
      expect(objects[0]!.source).toMatch(/^blob:/);
      expect(await (await fetch(objects[0]!.source)).text()).toBe(`bytes of ${slug}/${slug}.png`);
      expect(slugsRead().filter((read) => read !== slug)).toEqual([]);
    }
    expect(slugsRead()).toEqual([other]);
  });
});
