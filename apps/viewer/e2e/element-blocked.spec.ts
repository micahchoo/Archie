// <archie-viewer> where something keeps its files out: the host of the library, the policy of the page, or a computer
// without a network. The words say which, and they do not blame the visitor's connection or the file.
import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { embedPolicy } from "../../studio/src/share-link.js";
import { go, openContracts, openPage, publishedZip } from "./element.js";
import { inkOf } from "./offline.js";

const AT = "https://files.test/library.archie.zip";
const said = (page: Page) => page.locator("archie-viewer").getByRole("alert");
let zip: Buffer;
test.beforeAll(async () => { zip = Buffer.from(await publishedZip((path) => !path.includes("/") || path.startsWith("screenshots/"))); });

/** The library at `AT`, in a page with this policy. */
async function embed(page: Page, { policy = "", cors = true, target = "" } = {}) {
  const log = await openPage(page, "", { policy });
  // Playwright adds the header that lets a page read when a test leaves it out, so a host that does not names another page.
  await page.route("https://files.test/**", (route) => route.fulfill({ contentType: "application/zip", headers: { "access-control-allow-origin": cors ? "*" : "https://other.test" }, body: zip }));
  await page.evaluate(([src, target]) => {
    const el = document.createElement("archie-viewer");
    el.setAttribute("src", src!);
    if (target) el.setAttribute("target", target);
    el.style.height = "700px";
    document.body.append(el);
  }, [AT, target]);
  return log;
}
const ITEM = "#/screenshots/o/o1";

test("a host that lets no other page read the file", async ({ page }) => {
  await embed(page, { cors: false });
  await expect(said(page)).toContainText("files.test does not let other pages read this library");
  await expect(said(page)).toContainText("CORS");
  await expect(said(page)).not.toContainText("connection");
});

test("a host that does not answer is still the connection's fault", async ({ page }) => {
  await openPage(page, '<archie-viewer src="https://nobody.test/library.archie.zip"></archie-viewer>');
  await expect(said(page)).toContainText("Check your connection");
});

test("a policy that does not let the page ask for the file", async ({ page }) => {
  await embed(page, { policy: "default-src 'self'" });
  await expect(said(page)).toContainText("The rules of this page don’t let this library load.");
  await expect(said(page)).toContainText("connect-src https://files.test");
});

test("a policy without blob: keeps the pictures out, and not the words", async ({ page }) => {
  await embed(page, { policy: "default-src 'self'; connect-src https://files.test" , target: ITEM });
  await expect(said(page)).toContainText("The rules of this page don’t let this image load.");
  await expect(said(page)).toContainText("img-src blob:");
  await page.evaluate(() => { document.querySelector("archie-viewer")!.target = ""; });
  const card = page.locator("a.card", { hasText: "Archie, Annotated" });
  await expect(card.locator(".cover-fallback"), "the name, and not the sign of a broken picture").toBeVisible();
});

test("a policy that keeps a recording out", async ({ page }) => {
  await openContracts(page, { policy: "default-src 'self'; img-src * data: blob:; connect-src * data:" });
  await go(page, "#/slow/o/tape");
  await expect(said(page).filter({ hasText: "recording" })).toContainText("needs media-src https://tracker.test");
});

test("the lines that Studio gives for a policy are enough", async ({ page }) => {
  const log = await embed(page, { policy: `default-src 'self'; ${embedPolicy(AT, "https://cdn.test/x.js").replace("https://cdn.test", "'self'")}`, target: ITEM });
  await expect.poll(() => inkOf(page.locator("archie-viewer .openseadragon-canvas canvas").first()), "the picture is drawn").toBeGreaterThan(50);
  expect(log.errors).toEqual([]);
});

test("without a network, the library and a recording say so", async ({ page, context }) => {
  await openContracts(page);
  await go(page, "#/contracts/o/audio");
  await expect(page.locator(".waveform canvas").first()).toBeAttached(); // Firefox takes the reader's own files away too, so the player comes first
  await page.route("https://tracker.test/**", (route) => route.abort());
  await context.setOffline(true);
  await go(page, "#/slow/o/tape");
  await expect(said(page).filter({ hasText: "recording" })).toContainText("You are not connected to the internet, so this recording can’t be loaded.");
  await page.evaluate(() => { document.querySelector("archie-viewer")!.src = "https://nobody.test/library.archie.zip"; });
  await expect(said(page)).toContainText("You are not connected to the internet, so this library can’t be loaded.");
});
