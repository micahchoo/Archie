// Another IIIF viewer knows a site only by its manifests. So a real export goes on a server here, in a folder below its
// top, and each address in a manifest is asked for as such a viewer does it.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test, type Page } from "@playwright/test";
import { openExport } from "./exhibit-pages.js";
import { createLocalArticle } from "./local-article.js";
import { readStored } from "./stored-text.js";

const readSite = (page: Page) => readStored(() => page.evaluate(async () => {
  const out: Record<string, string> = {};
  const walk = async (dir: any, at: string): Promise<void> => {
    for await (const [name, handle] of dir.entries()) {
      if (handle.kind === "directory") await walk(handle, `${at}${name}/`);
      else out[at + name] = /\.(json|html|txt|xml)$/.test(name) ? await (await handle.getFile()).text() : "picture";
    }
  };
  await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("site-out"), "");
  return out;
}));
/** Each address in it, as a JSON-LD reader finds it: from the file's own place, or from `@base`. */
function addressesIn(text: string, at: string): string[] {
  const doc = JSON.parse(text), found = new Set<string>(), context = [doc["@context"]].flat();
  const base = new URL(context.find((c) => c?.["@base"])?.["@base"] ?? "", at);
  JSON.stringify(doc, (key, value) => { if (key === "id" && typeof value === "string") found.add(new URL(value, base).href); return value; });
  return [...found];
}
/** These are names and not files (IIIF Presentation 3, section 3.2: such an address may give nothing). */
const isName = (url: string) => /\/canvas\/[^/]+(\/(page|painting)\/1)?$|\/range\/[^/]+$|\/annotations\/[^/.]+(\/v\d+)?$/.test(url);

test("each address in the manifests of an exported website leads to its file, with the address of the site and without", async ({ page }) => {
  test.setTimeout(90_000);
  let files: Record<string, string> = {};
  const server = createServer((req, res) => {
    const file = files[decodeURIComponent(req.url!.split("?")[0]!).replace("/museum/show/", "")];
    res.writeHead(file === undefined ? 404 : 200).end(file);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const site = `http://127.0.0.1:${(server.address() as AddressInfo).port}/museum/show/`;
  await page.addInitScript(() => {
    localStorage.setItem("archie.displayName.v1", "Tester");
    (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("site-out", { create: true });
  });
  const dialog = page.getByRole("dialog"), field = dialog.getByLabel("Address where the site will be (optional)"), folder = dialog.locator('[data-export="folder-viewer"]');
  const write = async (address: string) => {
    await openExport(page);
    await field.fill(address);
    await folder.click();
    await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 30_000 });
    await dialog.getByRole("button", { name: "Done" }).click();
    files = await readSite(page);
    const answers: Record<string, number> = {}, manifests = Object.keys(files).filter((path) => path.endsWith("/manifest.json"));
    expect(manifests).toHaveLength(1);
    for (const path of ["collection.json", ...manifests]) for (const url of addressesIn(files[path]!, site + path)) if (!isName(url)) answers[url.replace(site, "")] = (await fetch(url)).status;
    expect(Object.keys(answers)).toEqual(expect.arrayContaining([...manifests, expect.stringMatching(/\/assets\/.*\.jpg$/), expect.stringMatching(/\/assets-thumb\//), expect.stringMatching(/annotations\.json$/)]));
    expect(Object.entries(answers).filter(([, status]) => status !== 200)).toEqual([]);
    return JSON.parse(files[manifests[0]!]!);
  };
  try {
    await page.goto("/studio/");
    await createLocalArticle(page, "Old mill");
    await openExport(page);
    await expect(dialog.getByText("Without it the site works for visitors.")).toBeVisible();
    await field.fill("my site");
    await folder.click(); // nothing is written, and the field has the keyboard
    await expect(field).toBeFocused();
    await expect(dialog.getByRole("alert").filter({ hasText: "This is not the address of a website." })).toBeVisible();
    await page.keyboard.press("Escape");

    await write("");
    const whole = await write(`${site}index.html`);
    expect(whole["@context"]).toBe("http://iiif.io/api/presentation/3/context.json");
    expect(whole.id).toMatch(new RegExp(`^${site}[^/]+/manifest\\.json$`));
    expect(whole.items[0].items[0].items[0].body.format).toMatch(/^image\/(png|jpeg)$/);
    expect(files["sitemap.txt"]).toContain(`${site}index.html`);
    for (const path of Object.keys(files).filter((p) => /^[^/_]+\/index\.html$/.test(p))) expect(files[path]).toContain(`<link rel="canonical" href="${site}${path}">`);

    await page.reload();
    await openExport(page);
    await expect(field).toHaveValue(site); // it is known the next time
  } finally { server.close(); }
});
