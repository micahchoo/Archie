// A museum's manifest can have HTML in a description, a credit and a fact (IIIF Presentation 3). The author reads its words
// and links on About, and the value that is kept, and exported, is the one that the museum gave.
import { expect, test } from "@playwright/test";
import { goTo, storedFacts } from "./exhibit-pages.js";

const HOST = "https://museum.test", link = (words: string) => `<span>See <a href="${HOST}/${words}">the ${words}</a></span>`;
const manifest = {
  "@context": "http://iiif.io/api/presentation/3/context.json", id: `${HOST}/letters.json`, type: "Manifest", label: { none: ["Harbour letters"] },
  summary: { none: [link("story")] }, requiredStatement: { label: { none: ["Attribution"] }, value: { none: [link("credit")] } },
  metadata: [{ label: { none: ["Homepage"] }, value: { none: [link("record")] } }, { label: { none: ["Shelfmark"] }, value: { none: ["MS 1"] } }],
  items: [{ id: `${HOST}/c1`, type: "Canvas", label: { none: ["Page 1"] }, width: 800, height: 600,
    items: [{ type: "AnnotationPage", items: [{ type: "Annotation", motivation: "painting", body: { type: "Image", id: `${HOST}/one.jpg` } }] }] }],
};

test("a value with HTML is words and links on About, and stays as it was given until somebody edits it", async ({ page }) => {
  await page.route(`${HOST}/**`, (route) => (route.request().url().endsWith("letters.json") ? route.fulfill({ json: manifest }) : route.fulfill({ status: 404, body: "" })));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From a IIIF link", { exact: true }).click();
  await page.getByLabel("IIIF link").fill(`${HOST}/letters.json`);
  await page.getByRole("button", { name: /^Create/ }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Harbour letters" })).toBeVisible({ timeout: 20_000 });
  await goTo(page, "harbour-letters/about");

  const about = page.getByRole("main");
  for (const words of ["story", "credit", "record"]) await expect(about.getByRole("link", { name: `the ${words}` })).toHaveAttribute("href", `${HOST}/${words}`);
  await expect(about).not.toContainText("<");
  await expect(about.getByRole("textbox", { name: "Shelfmark" })).toHaveValue("MS 1");
  await expect(about.getByRole("textbox", { name: "Homepage" })).toHaveCount(0);

  await about.getByRole("button", { name: "Edit homepage" }).click();
  const field = about.getByRole("textbox", { name: "Homepage" });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(link("record"));
  await field.fill("<b>My</b>");
  await expect(field).toBeFocused(); // HTML that the author types does not take the field away
  await expect.poll(async () => (await storedFacts(page, "harbour-letters")).metadata?.[0]?.value).toBe("<b>My</b>");
  const facts = await storedFacts(page, "harbour-letters");
  expect([facts.summary, facts.requiredStatement.value]).toEqual([link("story"), link("credit")]);

  await page.reload();
  await expect(about.getByText("My", { exact: true })).toBeVisible();
});
