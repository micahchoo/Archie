import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

const SERVICE = "https://collections.library.yale.edu/iiif/2/1006231";
const PICTURE = fileURLToPath(new URL("../public/voynich/cosmological.jpg", import.meta.url));

/** The built-in Rosettes exhibit shows an image from Yale's server. Answer for that server, so that a test
 *  which opens the exhibit does not depend on it. One local picture stands for every tile: the canvas
 *  opens and paints, but what it paints is not the foldout. */
export async function serveRosettes(page: Page): Promise<void> {
  await page.route(`${SERVICE}/**`, (route) => {
    const headers = { "access-control-allow-origin": "*" };
    if (!route.request().url().endsWith("/info.json")) return route.fulfill({ path: PICTURE, headers });
    return route.fulfill({
      headers,
      json: {
        "@context": "http://iiif.io/api/image/2/context.json",
        "@id": SERVICE,
        protocol: "http://iiif.io/api/image",
        profile: ["http://iiif.io/api/image/2/level2.json"],
        width: 7925, height: 7268, // as in apps/viewer/fixtures/voynich.ts
        tiles: [{ width: 1024, scaleFactors: [1, 2, 4, 8] }],
      },
    });
  });
}
