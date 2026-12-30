// The folder and the file that Studio saves are the author's own: hidden items are in them. A reader opens them from the
// disk of the person who has them, and not from a server, where somebody put the wrong one.
import { expect, test, type Page } from "@playwright/test";
import { asExhibitId, asLibraryId, asObjectId, forDisk, MemoryFilesystem, publishLibrary, tryResolveFile, ZipFilesystem, type Filesystem, type Library } from "@render/core";
import { goOffline } from "./offline.js";

const library = {
  id: asLibraryId("l"), title: "Harbour work",
  exhibits: [
    { id: asExhibitId("e"), slug: "boats", title: "Boats", objects: [{ id: asObjectId("o"), source: "https://x.test/a.jpg", label: "The donor's boat", hidden: true }] },
    { id: asExhibitId("f"), slug: "nets", title: "Nets", objects: [{ id: asObjectId("n"), source: "https://x.test/n.jpg", label: "A net" }] },
  ],
} as unknown as Library;
async function write(fs: Filesystem, saved: boolean): Promise<void> {
  const [it, options] = saved ? forDisk(library, { baseUrl: "" }) : [library, { baseUrl: "", presentOnly: true as const }];
  await publishLibrary(fs, it, () => [], options);
}
async function zipOf(saved: boolean): Promise<Buffer> { const fs = new ZipFilesystem(); await write(fs, saved); return Buffer.from(await fs.toZip()); }

const AT = "https://harbour.test/", headers = { "access-control-allow-origin": "*" };
async function serve(page: Page): Promise<void> {
  await goOffline(page);
  for (const [name, saved] of [["work", true], ["site", false]] as const) {
    const tree = new MemoryFilesystem(), zip = await zipOf(saved);
    await write(tree, saved);
    await page.route(`${AT}${name}.archie.zip`, (route) => route.fulfill({ body: zip, headers }));
    await page.route(`${AT}${name}/**`, async (route) => {
      const file = await tryResolveFile(tree, new URL(route.request().url()).pathname.split("/").slice(2));
      return file ? route.fulfill({ body: Buffer.from(await new Response(await file.readable()).arrayBuffer()), headers }) : route.fulfill({ status: 404, headers });
    });
  }
}
async function openFrom(page: Page, address: string) { await page.goto("about:blank"); await page.goto(`./#/?src=${encodeURIComponent(AT + address)}`); }
const title = (page: Page) => page.getByRole("heading", { name: "Harbour work" });
const refusal = (page: Page) => page.getByText("This is a saved library, not the website.");

test("a saved library does not open from a server, as a folder or as a file, and shows nothing of it", async ({ page }) => {
  await serve(page);
  for (const at of ["work.archie.zip", "work/"]) {
    await openFrom(page, at);
    await expect(refusal(page), at).toBeVisible();
    await expect(page.getByText(/Harbour work|donor/)).toHaveCount(0);
  }
  for (const at of ["site.archie.zip", "site/"]) {
    await openFrom(page, at);
    await expect(title(page), at).toBeVisible();
  }
});

for (const way of ["the button", "a drop"]) {
  test(`a person opens it from their disk with ${way}`, async ({ page }) => {
    await serve(page);
    const file = { name: "work.archie.zip", mimeType: "application/zip", buffer: await zipOf(true) };
    await openFrom(page, "work/");
    await expect(refusal(page)).toBeVisible();
    if (way === "the button") await page.locator('input[type="file"]').setInputFiles(file);
    else {
      const dropped = await page.evaluateHandle(([bytes, name]) => {
        const data = new DataTransfer();
        data.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name, { type: "application/zip" }));
        return data;
      }, [file.buffer.toString("base64"), file.name] as const);
      await refusal(page).dispatchEvent("drop", { dataTransfer: dropped });
    }
    await expect(title(page)).toBeVisible();
  });
}
