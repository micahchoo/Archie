import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";

const YALE = "https://collections.library.yale.edu/iiif/2/";
const PICTURE = fileURLToPath(new URL("../public/voynich/cosmological.jpg", import.meta.url));

const ROSETTES = { id: "1006231", width: 7925, height: 7268 }; // sizes as in apps/viewer/fixtures/voynich.ts
export const ASTRONOMICAL = { id: "1006194", width: 4972, height: 3738 };

/** The examples show images from Yale's server. Answer for that server, so that a test which opens one does not
 *  depend on it. One local picture stands for every tile: the canvas opens and paints, but what it paints is not
 *  the page of the book. */
export async function serveYale(page: Page, { id, width, height }: typeof ROSETTES): Promise<void> {
  await page.route(`${YALE}${id}/**`, (route) => {
    const headers = { "access-control-allow-origin": "*" };
    if (!route.request().url().endsWith("/info.json")) return route.fulfill({ path: PICTURE, headers });
    return route.fulfill({
      headers,
      json: {
        "@context": "http://iiif.io/api/image/2/context.json",
        "@id": YALE + id,
        protocol: "http://iiif.io/api/image",
        profile: ["http://iiif.io/api/image/2/level2.json"],
        width, height,
        tiles: [{ width: 1024, scaleFactors: [1, 2, 4, 8] }],
      },
    });
  });
}
export const serveRosettes = (page: Page): Promise<void> => serveYale(page, ROSETTES);
