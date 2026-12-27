import { test, expect } from "@playwright/test";
import { canvasInk, goOfflineCounting, openPaintedNarrative } from "./offline.js";

// THE PREMISE, ASSERTED. Every canvas test in this suite — the halo in selection.spec.ts, the
// keyboard ladder in canvas-keyboard.spec.ts, the V48 clearance in occlusion.spec.ts — rests on one
// fact: `screenshots` is a self-contained exhibit whose images come from the same origin as the app,
// so OpenSeadragon opens and paints with the network cut.
//
// That fact is a property of the SEED and of the publish step, not of any code those specs touch. If
// someone repoints a screenshots object at a remote service, or the publish step stops copying the
// assets, every one of those specs would go quietly vacuous — asserting nothing about a canvas that
// no longer exists, and still passing: "no halo before anything is selected" once ran on `voynich`,
// where no halo could ever be drawn. So the premise gets its own failing
// test rather than a comment.
//
// Measured on the build this was written against: 21 distinct local images, 0 aborted remote
// requests, 0 responses >= 400, canvas 860x720 with 660 distinct sampled colours, 87 published
// notes (68 region-targeted, 19 whole-object).

test.describe("the screenshots exhibit is self-contained (the premise every canvas spec rests on)", () => {
  test("it paints a deep-zoom canvas with the network cut", async ({ page }) => {
    const traffic = await goOfflineCounting(page);
    await openPaintedNarrative(page);

    // Ink, not presence. OSD mounts its canvas before any tile arrives, so `toBeVisible` is true of a
    // blank viewer — see canvasInk's header for why DISTINCT COLOURS is the measure and not alpha.
    expect(await canvasInk(page), "the canvas mounted but never painted").toBeGreaterThan(50);

    expect(traffic.blocked, `remote requests: ${traffic.blocked.join(" | ")}`).toHaveLength(0);
    expect(traffic.bad, `4xx/5xx: ${traffic.bad.join(" | ")}`).toHaveLength(0);
    expect(traffic.failed, `failed: ${traffic.failed.join(" | ")}`).toHaveLength(0);
    expect(traffic.images.size).toBeGreaterThan(0);
    for (const url of traffic.images) expect(url).toMatch(/^http:\/\/(localhost|127\.0\.0\.1)/);
  });

  test("every section's image is served locally, not just the first", async ({ request }) => {
    // One local image would pass the test above with twenty remote ones behind it. So ask the server for
    // the image of every section. The manifest names them by their public address, which the app swaps for
    // the address it is served from; that swap is covered by the test above and by
    // narrative-coupling.spec.ts, which waits for a second section's image.
    const manifest = (await (await request.get("./published/screenshots/manifest.json")).json()) as {
      id: string;
      items: { id: string; items: { items: { body: { id: string } }[] }[] }[];
      structures: { items: { id: string }[] }[];
    };
    const home = new URL(".", manifest.id).href;
    const images = new Set<string>();
    for (const section of manifest.structures) {
      const canvas = manifest.items.find((c) => c.id === section.items[0]!.id.split("#")[0]);
      const image = canvas?.items[0]?.items[0]?.body.id ?? "a section with no image";
      expect(image.startsWith(home), `${image} is not one of the exhibit's own files`).toBe(true);
      images.add(image);
      const res = await request.get(`./published/screenshots/${image.slice(home.length)}`);
      expect(res.status(), image).toBe(200);
      expect(res.headers()["content-type"], image).toMatch(/^image\//);
    }
    expect(manifest.structures.length).toBeGreaterThan(1);
    expect(images.size).toBe(manifest.structures.length);
  });
});
