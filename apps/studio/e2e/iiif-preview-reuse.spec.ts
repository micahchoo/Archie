import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, type Page } from "@playwright/test";

// The IIIF path reads the manifest for its preview; Create must import what was previewed, not download it
// again. A real local server, not page.route: `no-cache` with no validator is what many IIIF hosts amount to,
// and only a server can count the full bodies that the browser's HTTP cache did not absorb.
type Scope = "new exhibit" | "add to exhibit";
const SCOPES: Scope[] = ["new exhibit", "add to exhibit"];

let server: http.Server;
let origin = "";
let gets: Record<string, number> = {};

const manifest = (name: string) => ({
  "@context": "http://iiif.io/api/presentation/3/context.json",
  id: `${origin}/${name}`,
  type: "Manifest",
  label: { none: [`Manifest ${name}`] },
  items: [{ id: `${origin}/${name}/c1`, type: "Canvas", label: { none: [`Page of ${name}`] }, width: 800, height: 600,
    items: [{ type: "AnnotationPage", items: [{ type: "Annotation", motivation: "painting", body: { type: "Image", id: `${origin}/${name}.jpg` } }] }] },
    ...(name === "gaps" ? [{ id: `${origin}/${name}/c2`, type: "Canvas", width: 800, height: 600, items: [], annotations: [{ type: "AnnotationPage", items: [{ type: "Annotation" }] }] }] : [])],
});

test.beforeEach(async () => {
  gets = {};
  server = http.createServer((req, res) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "cache-control": "no-cache" };
    const name = req.url!.slice(1);
    if (req.method !== "GET" || !["one", "two", "gaps"].includes(name)) { res.writeHead(404, headers).end(); return; }
    gets[name] = (gets[name] ?? 0) + 1;
    res.writeHead(200, { ...headers, "content-type": "application/json" }).end(JSON.stringify(manifest(name)));
  });
  await new Promise<void>((ready) => server.listen(0, "localhost", ready));
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
});
test.afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((closed) => server.close(() => closed()));
});

async function openIiifPath(page: Page, scope: Scope) {
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  if (scope === "add to exhibit") {
    await page.getByText("Start empty", { exact: true }).click();
    await page.getByLabel("Exhibit title").fill("Mine");
    await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
    await page.getByRole("button", { name: /Add media/ }).first().click();
  }
  await page.getByText("From a IIIF link", { exact: true }).click();
}

async function preview(page: Page, name: string) {
  await page.getByLabel("IIIF link").fill(`${origin}/${name}`);
  await expect(page.getByText(`Manifest ${name}`, { exact: true })).toBeVisible();
}

const create = (page: Page) => page.getByRole("button", { name: /^(Create exhibit|Add to exhibit)$/ }).click();
const mediaItems = (page: Page) => page.getByRole("group", { name: "Media items — reading order" });

for (const scope of SCOPES) {
  test(`${scope}: preview then create downloads the manifest once`, async ({ page }) => {
    await openIiifPath(page, scope);
    await preview(page, "one");
    await create(page);
    await expect(mediaItems(page)).toContainText("Page of one", { timeout: 20_000 });
    expect(gets).toEqual({ one: 1 });
    if (scope === "new exhibit") { // FLOW-034: titled from the manifest, and still there after a reload
      const heading = page.getByRole("heading", { name: "Manifest one", exact: true });
      await expect(heading).toBeVisible();
      await page.reload();
      await expect(heading).toBeVisible({ timeout: 20_000 });
      await expect(mediaItems(page)).toContainText("Page of one");
    }
  });
}

// One scope only: the link field and the plan it clears are the same code in both.
test("new exhibit: a link edited after its preview imports the new manifest", async ({ page }) => {
  await openIiifPath(page, "new exhibit");
  await preview(page, "one");
  await preview(page, "two");
  await create(page);
  await expect(mediaItems(page)).toContainText("Page of two", { timeout: 20_000 });
  await expect(mediaItems(page)).not.toContainText("Page of one");
  expect(gets).toEqual({ one: 1, two: 1 });
});

for (const scope of SCOPES) {
  test(`${scope}: says what it leaves out, before the import and after it`, async ({ page }) => {
    const leftOut = "Left out: 1 canvas with nothing Archie can show · 1 note.";
    await openIiifPath(page, scope);
    await preview(page, "gaps");
    await expect(page.getByRole("dialog").getByText(leftOut, { exact: true })).toBeVisible();
    await create(page);
    await expect(mediaItems(page)).toContainText("Page of gaps", { timeout: 20_000 });
    await expect(page.getByText(`Added 1 media item. ${leftOut}`)).toBeVisible();
  });
}
