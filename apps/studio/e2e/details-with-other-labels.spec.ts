// A IIIF link can name a field as Archie does, but in other capitals, and another library can hold a value with a space at
// its end. The form shows such an entry in its own way. It did so without end, and the page stood still.
import { test, expect } from "@playwright/test";

const host = "https://archie-iiif.test";
const metadata = [{ label: { en: ["DATE"] }, value: { en: ["1880"] } }, { label: { en: ["creator"] }, value: { en: ["Ada"] } }];
const canvas = (n: number) => ({ type: "Canvas", label: { none: [`Page ${n}`] }, width: 800, height: 600, metadata,
  items: [{ type: "AnnotationPage", items: [{ type: "Annotation", motivation: "painting", body: { type: "Image", id: `${host}/${n}.jpg` } }] }] });

test("the details of an item from a IIIF link open, take text and go on to the next item", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(`${host}/**`, (route) => route.request().url().endsWith("manifest.json")
    ? route.fulfill({ json: { "@context": "https://iiif.io/api/presentation/3/context.json", type: "Manifest", label: { none: ["Harbour"] }, metadata, items: [canvas(1), canvas(2)] } })
    : route.fulfill({ status: 404, body: "" }));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByLabel("IIIF link").fill(`${host}/manifest.json`);
  await page.getByRole("button", { name: /^Create/ }).last().click();
  await page.getByRole("button", { name: "Details — Page 1", exact: true }).click();
  const drawer = page.getByRole("dialog", { name: "Item details" });
  await drawer.getByRole("tab", { name: /Metadata/ }).click();
  await drawer.getByRole("textbox", { name: "DATE" }).fill("1881");
  await expect(drawer.getByRole("textbox", { name: "creator" })).toHaveValue("Ada");
  await drawer.getByRole("button", { name: "Next item" }).click();
  await expect(drawer.getByText("2 of 2")).toBeVisible();
  await drawer.getByRole("tab", { name: /Metadata/ }).click();
  await expect(drawer.getByRole("textbox", { name: "DATE" })).toHaveValue("1880");
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(drawer).toHaveCount(0);
  await page.getByRole("link", { name: /^About/ }).or(page.getByRole("button", { name: /^About/ })).first().click();
  await expect(page.getByRole("textbox", { name: "DATE" })).toHaveValue("1880");
  await expect(page.getByText(/^Only in this browser/).first()).toBeVisible();

  // Another person's library: nothing trimmed this value.
  await page.goto("/studio/boot-error.js"); // Studio's origin and storage, none of its code
  await page.evaluate(async () => {
    const file = await (await (await navigator.storage.getDirectory()).getDirectoryHandle("archie-demo-project")).getFileHandle("library.json");
    const text = await (await file.getFile()).text(), other = text.replaceAll('"1880"', '" 1880 "');
    if (other === text) throw new Error("no value 1880 is stored");
    const out = await file.createWritable();
    await out.write(other); await out.close();
  });
  await page.goto("/studio/");
  await page.getByRole("button", { name: /^Harbour/ }).first().click();
  await page.getByRole("button", { name: "Details — Page 2", exact: true }).click();
  await drawer.getByRole("tab", { name: /Metadata/ }).click();
  await drawer.getByRole("textbox", { name: "creator" }).fill("Ada L.");
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(drawer).toHaveCount(0);
  expect(errors).toEqual([]);
});
