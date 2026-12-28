import { test, expect, type Page } from "@playwright/test";
import { expectStored } from "./stored-text.js";
import { chooseFiles } from "./from-computer.js";
import { openExport } from "./exhibit-pages.js";

// Publishing to GitHub from a browser, with a pasted token. GitHub is answered here: nothing reaches the
// network, and the token is not a real one.

const SITE = "https://e2e-tester.github.io/rosettes/";

test.setTimeout(90_000);

/** An empty branch that accepts everything. The files wait until `release` is called. */
async function fakeGitHub(page: Page) {
  const pushed: string[] = [];
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request(), sha = "c".repeat(40);
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "GET") return route.fulfill({ status: 404, headers, json: {} });
    if (request.url().endsWith("/git/blobs")) await released;
    if (request.url().endsWith("/git/trees")) pushed.push(request.postData()!);
    return route.fulfill({ status: 201, headers, json: { sha, html_url: "https://github.com/e2e-tester/rosettes/commit/1" } });
  });
  return { pushed, release };
}

/** An exhibit of the author's own, with one stored picture. */
async function ownExhibit(page: Page) {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "E2E Tester"));
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, ["public/voynich/article.png"]);
  await page.getByRole("dialog").getByLabel(/title|name/i).first().fill("Family Letters");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expectStored(page, "family-letters");
}
const openPublish = async (page: Page) => {
  await page.getByRole("button", { name: "Publish library" }).click();
  return page.getByRole("dialog", { name: "Publish" });
};

test("a first publish has links to the pages on GitHub and takes a pasted address, and the next one needs only a token", async ({ page }) => {
  const github = await fakeGitHub(page);
  await ownExhibit(page);
  const dialog = await openPublish(page);
  await expect(dialog.getByRole("radio", { name: /GitHub Pages/ })).toBeChecked();
  const publish = dialog.getByRole("button", { name: "Publish", exact: true });
  await publish.click();

  await expect(dialog.getByRole("link", { name: "Create a repository on GitHub" })).toHaveAttribute("href", "https://github.com/new?name=archie-library&visibility=public");
  await expect(dialog.getByRole("link", { name: "Create a token on GitHub" })).toHaveAttribute("href", /personal-access-tokens\/new\?name=Archie&contents=write&pages=write$/);
  await expect(publish).toBeDisabled();
  await expect(publish).toHaveAccessibleDescription("Add the repository to publish to.");

  /** True when the browser is left to paste the text itself. */
  const paste = (text: string) => dialog.getByLabel("Repository", { exact: true }).evaluate((field, value) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData("text", value);
    return field.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  }, text);
  expect(await paste("rosettes")).toBe(true);
  expect(await paste("https://github.com/e2e-tester/rosettes")).toBe(false);
  await expect(dialog.getByLabel("Owner")).toHaveValue("e2e-tester");
  await expect(dialog.getByLabel("Repository", { exact: true })).toHaveValue("rosettes");
  await expect(dialog.getByText(`Your site will be at ${SITE}`)).toBeVisible();
  await expect(publish).toHaveAccessibleDescription("Paste an access token to publish.");
  await dialog.getByText("Branch and original photos").click();
  await dialog.getByLabel("Branch").fill("docs-site");
  await dialog.getByLabel("Access token").fill("not-a-real-token");
  await publish.click();

  // What is being done, and how far it is. It goes on when the box is closed, and the button leads back.
  const upload = dialog.getByRole("progressbar", { name: "Uploading the files" });
  await expect(upload).toHaveAttribute("value", "0", { timeout: 60_000 });
  await expect(dialog.getByText(/Keep this tab open/)).toBeVisible();
  await expect(dialog.getByRole("textbox")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toHaveCount(0);
  await openPublish(page);
  await expect(upload).toBeVisible();
  github.release();
  await expect(dialog.getByRole("heading", { name: "Published to GitHub Pages." })).toBeVisible({ timeout: 60_000 });
  expect(github.pushed.join()).toContain(`${SITE}family-letters/manifest.json`);
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.reload();
  await openPublish(page);
  const token = dialog.getByLabel("Access token");
  await expect(token).toBeFocused();
  await expect(token).toHaveValue("");
  await expect(dialog.getByLabel("Owner")).toHaveValue("e2e-tester");
  await expect(dialog.getByLabel("Repository", { exact: true })).toHaveValue("rosettes");
  await expect(dialog.getByText("on the docs-site branch")).toBeVisible(); // a publish replaces all that is on it
  await expect(dialog.getByRole("link", { name: SITE })).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify([localStorage, sessionStorage]))).not.toContain("not-a-real-token");

  await dialog.getByRole("button", { name: /Back/ }).click();
  await expect(dialog.locator("[data-destination]")).toHaveCount(3);
  await page.keyboard.press("Escape");

  // The browser's Back closes the dialog without its own Close, and forgets a token that was typed.
  await page.goto("/studio/#/");
  await page.goto("/studio/#/family-letters");
  await expect(page.getByRole("button", { name: "Exhibits" })).toBeVisible();
  await openPublish(page);
  await token.fill("not-a-real-token");
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await openPublish(page);
  await expect(token).toHaveValue("");
});

test("a file that stops the publish is named alone, with the reason at the button, and is forgotten once it is repaired", async ({ page }) => {
  await ownExhibit(page);
  /** Put this text where the picture is; null puts the picture back. */
  const replaceImage = (text: string | null) => page.evaluate(async (pointer) => {
    const walk = async (dir: any, at: string): Promise<any> => {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === "directory") { const found = await walk(h, `${at}/${name}`); if (found) return found; }
        else if (at.endsWith("family-letters/assets") && !name.endsWith(".crswap")) return h;
      }
    };
    const w = window as any, root = await navigator.storage.getDirectory();
    let file: any;
    while (!(await (file = await walk(root, ""))?.getFile())?.size) await new Promise((r) => setTimeout(r, 50)); // it is stored after the exhibit
    w.__image ??= await (await file.getFile()).arrayBuffer();
    const out = await file.createWritable();
    await out.write(pointer ?? w.__image);
    await out.close();
  }, text);
  await replaceImage("version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 12345\n");
  const dialog = await openPublish(page);
  await expect(dialog.getByRole("radio", { name: /GitHub Pages/ })).toBeChecked();
  const publish = dialog.getByRole("button", { name: "Publish", exact: true });
  await publish.click();
  await expect(dialog.getByRole("alert")).toContainText("1 file is a Git LFS placeholder");
  await expect(dialog.getByRole("alert").getByRole("listitem")).toHaveText("Family Letters · article");
  await expect(dialog.getByText(/No credit or licence/)).toHaveCount(0);
  await expect(publish).toHaveAccessibleDescription("Publishing is off until the files above are replaced.");

  await page.keyboard.press("Escape");
  await replaceImage(null);
  await openPublish(page);
  await expect(dialog.getByRole("radio", { name: /GitHub Pages/ })).toBeChecked();
  await publish.click();
  await expect(dialog.getByText("No credit or licence for 1 item, 1 exhibit and the library")).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("a copy of a library with no name of its own is named after its only exhibit", async ({ page }) => {
  await ownExhibit(page);
  await openExport(page);
  const dialog = page.getByRole("dialog", { name: "Publish" });
  await dialog.locator('[data-export="zip"]').click();
  await expect(dialog.getByLabel(/^File name/)).toHaveValue("family-letters");
});
