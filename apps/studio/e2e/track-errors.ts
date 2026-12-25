import type { Page } from "@playwright/test";

// "The Rosettes" streams folios from a remote IIIF service, so tile/CORS/4xx load failures are
// expected in a headless run and are NOT app faults.
const RESOURCE_NOISE =
  /Failed to load resource|net::ERR|ERR_|status of 4|status of 5|IIIF|openseadragon|CORS|Content Security|favicon|preload/i;

/** Collect uncaught exceptions and app-origin console errors. `extraNoise` widens the console filter
 *  for one spec without loosening it for the others. */
export function trackErrors(page: Page, extraNoise?: RegExp) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("console", (m) => {
    const text = m.text();
    if (m.type() === "error" && !RESOURCE_NOISE.test(text) && !extraNoise?.test(text)) consoleErrors.push(text);
  });
  return { pageErrors, consoleErrors };
}
