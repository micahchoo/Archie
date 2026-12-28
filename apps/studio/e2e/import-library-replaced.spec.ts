// A person starts to open a library, and imports a IIIF collection while it is still being copied. The opened
// library takes the place of the one that the import adds to, and it has exhibits at the same addresses.
// Nothing here waits for a time: the test holds the copy and the manifests, and lets each go.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { test, expect, type Page } from "@playwright/test";
import { expectStored, storedExhibits } from "./stored-text.js";
import { libraryButton, libraryMenu } from "./exhibit-pages.js";

const FOLDER = "picked-folder";
const VOLUMES = [0, 1, 2, 3, 4, 5];
const OWN = VOLUMES.map((i) => ({ title: `Volume ${i}`, objects: [`own page ${i}`] }));

let server: http.Server;
let origin = "";
let letManifestsGo: () => void;
/** All manifests after the first one wait for this. */
let manifestsMayGo: Promise<void>;

const manifest = (i: number) => ({
  "@context": "http://iiif.io/api/presentation/3/context.json",
  id: `${origin}/m${i}`, type: "Manifest", label: { none: [`Volume ${i}`] },
  items: [{ id: `${origin}/m${i}/c1`, type: "Canvas", label: { none: [`imported page ${i}`] }, width: 800, height: 600,
    items: [{ type: "AnnotationPage", items: [{ type: "Annotation", motivation: "painting", body: { type: "Image", id: `${origin}/m${i}.jpg` } }] }] }],
});

test.beforeEach(async () => {
  manifestsMayGo = new Promise((go) => { letManifestsGo = go; });
  server = http.createServer(async (req, res) => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "content-type": "application/json" };
    if (req.url === "/collection") {
      res.writeHead(200, headers).end(JSON.stringify({ id: `${origin}/collection`, type: "Collection", label: { none: ["Set"] },
        items: VOLUMES.map((i) => ({ id: `${origin}/m${i}`, type: "Manifest", label: { none: [`Volume ${i}`] } })) }));
      return;
    }
    const i = VOLUMES.find((v) => req.url === `/m${v}`);
    if (req.method !== "GET" || i === undefined) { res.writeHead(404, headers).end(); return; }
    if (i > 0) await manifestsMayGo;
    res.writeHead(200, headers).end(JSON.stringify(manifest(i)));
  });
  await new Promise<void>((ready) => server.listen(0, "localhost", ready));
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;
});
test.afterEach(async () => {
  letManifestsGo();
  server.closeAllConnections();
  await new Promise<void>((closed) => server.close(() => closed()));
});

const started = async (page: Page) => {
  await expect(libraryButton(page)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(async () => (await navigator.locks.query()).held?.some((l) => l.name?.startsWith("archie.writer.")))).toBe(true);
  await expectStored(page, '"exhibits"');
};

/** Save a library with the volumes 0 to 5 to a folder, then leave only the examples in the browser. */
async function savedLibrary(page: Page): Promise<void> {
  await page.addInitScript((folder) => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    const proto = (globalThis as any).FileSystemDirectoryHandle.prototype;
    for (const name of ["queryPermission", "requestPermission"]) Object.defineProperty(proto, name, { configurable: true, value: async () => "granted" });
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle(folder, { create: true });
    // The opened library is copied into a new directory of the store. `holdCopy` makes the copy wait.
    const w = window as any, real = proto.getDirectoryHandle;
    w.holdCopy = () => { w.copyMayGo = new Promise<void>((go) => { w.letCopyGo = go; }); };
    proto.getDirectoryHandle = async function (name: string, options?: { create?: boolean }) {
      if (/^lib-/.test(name) && options?.create && w.copyMayGo) { w.copyStarted = true; await w.copyMayGo; }
      return real.call(this, name, options);
    };
  }, FOLDER);
  await page.goto("/studio/");
  await started(page);
  const examples = await page.evaluate(async (volumes) => {
    const store = await import("/studio/src/store.ts" as string);
    const meta = await store.loadLibraryMeta();
    await store.saveLibraryMeta({ ...meta, exhibits: [...meta.exhibits, ...volumes.map((v) => ({
      id: `ex-volume-${v}`, slug: `volume-${v}`, title: `Volume ${v}`,
      objects: [{ id: `own-${v}`, source: "https://iiif.invalid/own.jpg", label: `own page ${v}`, width: 40, height: 30, mediaType: "image" }],
    }))] });
    return meta;
  }, VOLUMES);
  await page.reload();
  await started(page);
  await page.keyboard.press("Control+s");
  await expect(page.getByText(/Saved · folder/).first()).toBeVisible({ timeout: 60_000 });
  await page.evaluate(async (meta) => {
    await (await import("/studio/src/store.ts" as string)).saveLibraryMeta(meta);
    localStorage.removeItem("archie.activeBinding.v1");
  }, examples);
  await page.reload();
  await started(page);
  expect(await volumes(page)).toEqual([]);
}
const volumes = async (page: Page) => (await storedExhibits(page)).filter((e) => e.title.startsWith("Volume"));

async function openAndHold(page: Page): Promise<void> {
  await page.evaluate(() => (window as any).holdCopy());
  await libraryMenu(page, "Open a library folder…");
  await expect.poll(() => page.evaluate(() => (window as any).copyStarted)).toBe(true);
}
async function letTheLibraryOpen(page: Page): Promise<void> {
  await page.evaluate(() => (window as any).letCopyGo());
  await expect(page.getByText(/Saved · folder/)).toBeVisible({ timeout: 60_000 });
}
async function startImport(page: Page): Promise<void> {
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByLabel("IIIF link").fill(`${origin}/collection`);
  await page.getByRole("button", { name: `Create ${VOLUMES.length} exhibits` }).click();
}
const dialog = (page: Page) => page.getByRole("dialog");
async function expectNothingToUndo(page: Page): Promise<void> {
  await expect(dialog(page).getByRole("heading", { name: "Another library is open" })).toBeVisible();
  await expect(dialog(page)).toContainText("The library that is open now was not changed.");
  await expect(dialog(page).getByRole("button", { name: "Undo import" })).toHaveCount(0);
}

test.setTimeout(120_000);

test("an import stops when another library is opened, and leaves that library as it was", async ({ page }) => {
  await savedLibrary(page);
  await openAndHold(page);
  await startImport(page);
  await expect(dialog(page).getByText(`Importing 1 of ${VOLUMES.length}…`)).toBeVisible();
  await letTheLibraryOpen(page);
  letManifestsGo();

  await expect(dialog(page).getByRole("button", { name: "Done" })).toBeVisible();
  expect(await volumes(page)).toEqual(OWN);
  await expectNothingToUndo(page);

  // The way on that the message names: the same list, into the library that is open now.
  await dialog(page).getByRole("button", { name: "Back to the list" }).click();
  await dialog(page).getByRole("button", { name: `Create ${VOLUMES.length} exhibits` }).click();
  await expect(dialog(page).getByRole("heading", { name: "Import complete" })).toBeVisible();
  const imported = VOLUMES.map((i) => ({ title: `Volume ${i}`, objects: [`imported page ${i}`] }));
  expect(await volumes(page)).toEqual([...OWN, ...imported]);
  await dialog(page).getByRole("button", { name: "Undo import" }).click();
  await expect.poll(() => volumes(page)).toEqual(OWN);
});

test("Undo of a finished import removes nothing from a library that was opened after it", async ({ page }) => {
  await savedLibrary(page);
  await openAndHold(page);
  letManifestsGo();
  await startImport(page);
  await expect(dialog(page).getByRole("heading", { name: "Import complete" })).toBeVisible();
  await letTheLibraryOpen(page);

  await dialog(page).getByRole("button", { name: "Undo import" }).click();
  await expectNothingToUndo(page);
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await page.reload();
  await started(page);
  expect(await volumes(page)).toEqual(OWN);
});
