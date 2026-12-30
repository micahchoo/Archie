import { crc32, deflateSync } from "node:zlib";
import { test, expect, type Page } from "@playwright/test";
import { expectStored, readStored } from "./stored-text.js";
import { chooseFiles } from "./from-computer.js";
import { openExport, openPlaces, skipName } from "./exhibit-pages.js";
import { aLook } from "./a-look.js";

// Publishing to GitHub from a browser, with a pasted token. GitHub is answered here: nothing reaches the
// network, and the token is not a real one.

const SITE = "https://e2e-tester.github.io/rosettes/";

test.setTimeout(90_000);

/** A branch that accepts everything, with `there` at its top. The files wait until `release` is called. */
async function fakeGitHub(page: Page, there: { path: string; type: string }[] | "refuses" | null = null, breaks = false) {
  const pushed: string[] = [], looked: string[] = [];
  let release!: () => void;
  const released = new Promise<void>((resolve) => { release = resolve; });
  await page.route("https://api.github.com/**", async (route) => {
    const request = route.request(), sha = "c".repeat(40);
    const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (request.method() === "GET" && request.url().includes("/git/trees/")) {
      looked.push(`${request.url().split("/repos/")[1]} ${(await request.allHeaders()).authorization}`);
      if (there === "refuses") return route.fulfill({ status: 500, headers, json: {} });
      if (there) return route.fulfill({ status: 200, headers, json: { truncated: false, tree: there } });
    }
    if (request.method() === "GET") return route.fulfill({ status: 404, headers, json: {} });
    if (there === "refuses") return route.fulfill({ status: 500, headers, json: {} });
    if (request.url().endsWith("/git/blobs")) await released;
    if (breaks) return route.fulfill({ status: 403, headers, json: { message: "no" } });
    if (request.url().endsWith("/git/trees")) pushed.push(request.postData()!);
    return route.fulfill({ status: 201, headers, json: { sha, html_url: "https://github.com/e2e-tester/rosettes/commit/1" } });
  });
  return { pushed, looked, release };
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
  return page.getByRole("dialog");
};
/** The three presses that lead a first publish to the GitHub steps. */
async function toGitHub(page: Page) {
  const dialog = await openPlaces(page);
  await expect(dialog.getByRole("radio", { name: /GitHub Pages/ })).toBeChecked();
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await aLook(page);
  return dialog;
}

test("a first publish explains its three steps, and the next one needs only a token", async ({ page }) => {
  const github = await fakeGitHub(page);
  await ownExhibit(page);
  await openPublish(page);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/Nothing is sent yet/)).toBeVisible();
  await page.keyboard.press("Escape");
  await toGitHub(page);
  const publish = dialog.getByRole("button", { name: "Publish", exact: true });

  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(["1. A GitHub account", "2. A place for the site", "3. A key for Archie"]);
  await expect(dialog.getByRole("link", { name: "Create a repository on GitHub" })).toHaveAttribute("href", "https://github.com/new?name=archie-library&visibility=public");
  await expect(dialog.getByRole("link", { name: "Create a token on GitHub" })).toHaveAttribute("href", /personal-access-tokens\/new\?name=Archie&contents=write&pages=write$/);
  await expect(publish).toBeDisabled();
  await expect(publish).toHaveAccessibleDescription("Paste the address of the repository first.");

  const address = dialog.getByLabel("Address of the repository");
  await address.fill("rosettes");
  await expect(address).toHaveAccessibleDescription(/It looks like https:\/\/github\.com\/your-name\/my-library/);
  const told = dialog.getByRole("status").filter({ hasText: "This is not the address of a repository." });
  await expect(told).toHaveCount(0); // not at each letter
  await address.press("Tab");
  await expect(told).toHaveCount(1);
  await address.fill("https://github.com/e2e-tester/rosettes");
  await expect(told).toHaveCount(0);
  const before = dialog.getByRole("region", { name: "When you press Publish" });
  await expect(before.locator("[data-publish-to]")).toHaveText(SITE);
  await expect(before).toContainText("Everybody on the internet");
  await expect(before).toContainText("The name in “Creator” stays in them");
  await expect(before.locator("[data-replaces]")).toContainText("Everything that is on the gh-pages branch");
  await expect(publish).toHaveAccessibleDescription("Paste the access token to publish.");
  await dialog.locator("summary", { hasText: "Branch" }).click();
  await dialog.getByLabel("Branch").fill("docs-site");
  expect(github.looked, "GitHub was asked before there was a token").toEqual([]);
  await dialog.getByLabel("Access token").fill("not-a-real-token");
  await expect(before.locator("[data-replaces]")).toHaveAttribute("data-replaces", "nothing");
  expect(github.looked).toEqual(["e2e-tester/rosettes/git/trees/docs-site?recursive=1 Bearer not-a-real-token"]);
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
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  await openPublish(page);
  await expect(upload).toBeVisible();
  github.release();
  await expect(dialog.getByRole("heading", { name: "Published to GitHub Pages." })).toBeVisible({ timeout: 60_000 });
  await dialog.getByText("If you move the site to another address").click();
  await expect(dialog.getByText("Links to the new address work. But link previews and search engines may still name this address")).toBeVisible();
  await expect(dialog.locator("[data-history-gone]")).toHaveCount(0); // a first publish took nothing away
  expect(github.pushed.join()).toContain(`${SITE}family-letters/manifest.json`);
  await dialog.getByText("The address says “404”").click();
  await expect(dialog.getByRole("link", { name: "the Pages settings on GitHub" })).toHaveAttribute("href", "https://github.com/e2e-tester/rosettes/settings/pages");
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.reload();
  await openPublish(page);
  const token = dialog.getByLabel("Access token");
  await expect(token).toBeFocused();
  await expect(token).toHaveValue("");
  await expect(dialog.getByRole("heading", { level: 3 })).toHaveText(["When you press Publish"]); // the steps are done once
  await expect(dialog.getByText("on the docs-site branch")).toBeVisible(); // a publish replaces all that is on it
  await expect(dialog.getByRole("link", { name: SITE })).toBeVisible();
  await dialog.getByRole("button", { name: "Publish to another place…" }).click();
  await expect(address).toHaveValue("https://github.com/e2e-tester/rosettes");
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

test("before the press, the form names what goes from the branch, and it does not wait when GitHub gives no answer", async ({ page }) => {
  const mine = ["index.html", "_viewer", "family-letters", "CNAME"].map((path) => ({ path, type: "blob" }));
  const there: { path: string; type: string }[] = [...mine, { path: "README.md", type: "blob" }, { path: "old-letters", type: "tree" },
    // In a folder that stays: the person's own are named, Archie's old ones only when they are original photos.
    ...["my-photo.txt", "canvas/old/annotations.json", "assets-original/a.tif", "assets-original/b.tif"].map((path) => ({ path: `family-letters/${path}`, type: "blob" }))];
  const github = await fakeGitHub(page, there);
  await ownExhibit(page);
  const dialog = await toGitHub(page);
  const publish = dialog.getByRole("button", { name: "Publish", exact: true });
  const replaces = dialog.locator("[data-replaces]");
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/rosettes");
  await dialog.getByLabel("Access token").pressSequentially("not-a-real-token");
  await expect(replaces.getByRole("listitem")).toHaveText(["family-letters/assets-original (a folder)", "README.md", "old-letters (a folder)", "family-letters/my-photo.txt"]);
  await expect(replaces).toContainText("There can be more: Archie could not check all files of this site."); // it has no list of Archie's files
  expect(github.looked).toHaveLength(1);
  await expect(publish).toHaveAccessibleDescription(/At least 4 things there will go away/); // the list can be out of view

  // The names are of one place. Another place is not known until GitHub answers for it.
  there.splice(0, there.length, ...Array.from({ length: 20 }, (_, i) => ({ path: `family-letters/mine-${i}.txt`, type: "blob" })), { path: "family-letters/assets-original/a.tif", type: "blob" });
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/many");
  await expect(replaces.getByRole("listitem")).toHaveCount(9);
  await expect(replaces.getByRole("listitem").first()).toHaveText("family-letters/assets-original (a folder)"); // never among those that are only counted
  await expect(replaces.getByRole("listitem").last()).toHaveText("…and 13 more");

  // Nothing is found, but an older Archie made the site: a file of the person's can be among its pictures.
  there.splice(0, there.length, { path: "family-letters/assets/a.jpg", type: "blob" });
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/older");
  await expect(replaces.getByRole("listitem")).toHaveCount(0);
  await page.waitForTimeout(1000); // the answer has come
  await expect(replaces).toHaveAttribute("data-replaces", "unknown");
  there.length = 0;
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/another");
  await expect(replaces).toHaveAttribute("data-replaces", "unknown");
  await expect(replaces).toHaveAttribute("data-replaces", "nothing");

  await page.unrouteAll();
  await fakeGitHub(page, "refuses");
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/third");
  await expect(replaces).toHaveAttribute("data-replaces", "unknown");
  await page.waitForTimeout(1000); // longer than the wait before the question: the answer has come
  await expect(replaces).toContainText("Everything that is on the gh-pages branch");
  await expect(publish).toBeEnabled();

  // A publish that failed says so where the person looks first, and has forgotten the token.
  await page.setViewportSize({ width: 1000, height: 600 });
  await publish.click();
  await expect(dialog.getByRole("alert")).toBeInViewport({ timeout: 60_000 });
  await expect(dialog.getByLabel("Access token")).toHaveValue("");
});

test("a publish that fails after the browser's Back closed its window says so on the page, and leads back", async ({ page }) => {
  const github = await fakeGitHub(page, null, true);
  await ownExhibit(page);
  const dialog = await toGitHub(page);
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/rosettes");
  await dialog.getByLabel("Access token").fill("not-a-real-token");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  const upload = dialog.getByRole("progressbar", { name: "Uploading the files" });
  await expect(upload).toBeVisible({ timeout: 60_000 });
  await page.goBack();
  await expect(dialog).toHaveCount(0);
  const answered = page.waitForResponse((r) => r.url().endsWith("/git/blobs") && r.request().method() === "POST");
  github.release();
  await answered;
  await expect(page.getByText("Your website was not published.", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(upload).toHaveCount(0);
  expect(github.pushed).toEqual([]);
});

/** A picture of one colour, so that a large one is a small file. */
function plainPng(width: number, height: number): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), crc = Buffer.alloc(4);
    size.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; // 8 bits, grey
  return Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", head), chunk("IDAT", deflateSync(Buffer.alloc((width + 1) * height))), chunk("IEND", Buffer.alloc(0))]);
}

test("before the press, the form says when GitHub may stop the publish, and only at the quality that sends so much", async ({ page }) => {
  await fakeGitHub(page);
  await page.goto("/studio/#/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "map.png", mimeType: "image/png", buffer: plainPng(6000, 5000) }]);
  await page.getByRole("dialog").getByLabel(/title|name/i).first().fill("Large Map");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expectStored(page, "large-map");
  const dialog = await toGitHub(page), limit = dialog.locator("[data-github-limit]");
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/rosettes");
  const before = dialog.getByRole("region", { name: "When you press Publish" });
  await before.getByText("Change", { exact: true }).click();
  await before.getByRole("radio", { name: /^Web quality/ }).check();
  await expect(limit).toHaveCount(0);
  await before.getByRole("radio", { name: /^Full quality/ }).check();
  await expect(limit).toHaveText(/^A first publish to a place sends about \d+ files\. GitHub takes only a limited number in a short time/);
  await dialog.getByLabel("Access token").fill("not-a-real-token");
  await expect(limit).toHaveText(/^This publish sends about \d+ files\./); // nothing is there yet
  await expect(dialog.getByRole("button", { name: "Publish", exact: true })).toBeEnabled();
  if (process.env.SHOT) await before.screenshot({ path: process.env.SHOT });
});

test("a form that is open while a picture is being added counts it when it is there", async ({ page }) => {
  await page.addInitScript(() => {
    const make = FileSystemFileHandle.prototype.createWritable;
    FileSystemFileHandle.prototype.createWritable = async function (...options) {
      if (this.name.endsWith(".png")) await new Promise<void>((go) => { Object.assign(window, { store: go }); });
      return make.apply(this, options);
    };
  });
  await fakeGitHub(page);
  await page.goto("/studio/#/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "map.png", mimeType: "image/png", buffer: plainPng(600, 500) }]);
  await page.getByRole("dialog").getByLabel(/title|name/i).first().fill("Slow Map");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expectStored(page, "slow-map");
  const dialog = await toGitHub(page);
  await dialog.getByLabel("Address of the repository").fill("e2e-tester/rosettes");
  const before = dialog.getByRole("region", { name: "When you press Publish" });
  await expect(before).toContainText("0 items in 1 exhibit");
  const release = setInterval(() => void page.evaluate(() => (window as { store?: () => void }).store?.()).catch(() => {}), 100); // each file of the picture
  await expect(before).toContainText("1 item in 1 exhibit");
  clearInterval(release);
});

test("a place is chosen also when an import ends just as the window opens", async ({ page }) => {
  // The import measures the library at its end, and is still at it when the window comes and asks for the size.
  await page.addInitScript(() => {
    const held = window as unknown as { storing: boolean; measured?: () => void };
    const { createWritable, getFile } = FileSystemFileHandle.prototype;
    held.storing = true;
    FileSystemFileHandle.prototype.createWritable = async function (...options) {
      while (held.storing && this.name.endsWith(".png")) await new Promise((go) => setTimeout(go, 20));
      return createWritable.apply(this, options);
    };
    FileSystemFileHandle.prototype.getFile = async function () {
      if (!held.measured && /archive-inventory/.test(new Error().stack!)) await new Promise<void>((go) => { held.measured = go; });
      return getFile.call(this);
    };
  });
  let come = () => {}, asked = () => {};
  const mayCome = new Promise<void>((go) => { come = go; }), opening = new Promise<void>((go) => { asked = go; });
  await page.route("**/src/Publish.svelte", async (route) => { asked(); await mayCome; await route.continue(); });
  await ownExhibit(page);
  await page.locator(".publish-signal").click();
  await opening; // an import that ends before Publish is opened measures nothing
  await page.evaluate(() => { Object.assign(window, { storing: false }); });
  await expect.poll(() => page.evaluate(() => "measured" in window), "the import measures").toBe(true);
  come();
  const dialog = page.getByRole("dialog");
  await dialog.locator('[data-way="web"]').click();
  await page.evaluate(() => (window as unknown as { measured: () => void }).measured());
  await skipName(dialog, dialog.getByRole("heading", { name: "Where should your website be?" }));
  await expect(dialog.getByRole("radio", { name: /GitHub Pages/ })).toBeChecked();
});

for (const chosen of [false, true]) test(`a picture that is stored while the places are open: ${chosen ? "the place that the person chose stays" : "a place and a quality with room for it are chosen"}`, async ({ page }) => {
  await page.addInitScript((large) => {
    const held = window as unknown as { storing: boolean };
    const { createWritable, getFile } = FileSystemFileHandle.prototype;
    held.storing = true;
    FileSystemFileHandle.prototype.createWritable = async function (...options) {
      while (held.storing && this.name.endsWith(".png")) await new Promise((go) => setTimeout(go, 20));
      return createWritable.apply(this, options);
    };
    FileSystemFileHandle.prototype.getFile = async function () {
      const measures = /archive-inventory/.test(new Error().stack!), file = await getFile.call(this);
      return large && measures ? Object.defineProperty(file, "size", { value: 40 * 1024 ** 3 }) : file; // GitHub has no room for it at full quality
    };
  }, !chosen);
  await ownExhibit(page);
  const dialog = await openPlaces(page), gitHub = dialog.getByRole("radio", { name: /GitHub Pages/ }), folder = dialog.getByRole("radio", { name: /A folder on this computer/ });
  await expect(gitHub).toBeChecked(); // for a library without a picture
  if (chosen) await folder.check();
  await page.evaluate(() => { Object.assign(window, { storing: false }); });
  await expect(dialog).toContainText("1 item");
  if (chosen) await expect(folder).toBeChecked();
  else await expect(dialog.locator("input[name=destination]:checked:enabled")).toHaveCount(1); // here GitHub too, at Web quality
});

test("a file that stops the publish is named alone, with the reason at the button, and is forgotten once it is repaired", async ({ page }) => {
  await ownExhibit(page);
  /** Put this text where the picture is; null puts the picture back. */
  const replaceImage = (text: string | null) => readStored(() => page.evaluate(async (pointer) => {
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
  }, text));
  await replaceImage("version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 12345\n");
  const dialog = await toGitHub(page);
  const publish = dialog.getByRole("button", { name: "Publish", exact: true });
  await expect(dialog.getByRole("alert")).toContainText("1 file is a Git LFS placeholder");
  await expect(dialog.getByRole("alert").getByRole("listitem")).toHaveText("Family Letters · article");
  await expect(dialog.getByText(/No credit or licence/)).toHaveCount(0);
  await expect(publish).toHaveAccessibleDescription("Publishing is off until the files above are replaced.");

  await page.keyboard.press("Escape");
  await replaceImage(null);
  await toGitHub(page);
  await expect(dialog.getByText("No credit or licence for 1 item, 1 exhibit and the library")).toBeVisible();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

test("a copy of a library with no name of its own is named after its only exhibit", async ({ page }) => {
  await ownExhibit(page);
  await openExport(page);
  const dialog = page.getByRole("dialog");
  await dialog.locator('[data-export="zip"]').click();
  await expect(dialog.getByLabel(/^File name/)).toHaveValue("family-letters");
});

test("an update that takes a deleted note off the site says that GitHub's history still has it", async ({ page }) => {
  await fakeGitHub(page).then((github) => github.release());
  const answer = (part: string, json: object) => page.route((url) => url.href.includes(`api.github.com/repos/e2e-tester/rosettes/${part}`),
    (route) => (route.request().method() === "GET" ? route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*" }, json }) : route.fallback()));
  const wasThere = [{ path: "family-letters", type: "tree", sha: "t" }, { path: "family-letters/annotations/history/01OLD.json", type: "blob", sha: "b" }];
  await answer("git/ref/heads/", { object: { sha: "tip" } });
  await answer("git/commits/", { tree: { sha: "old" } });
  await answer("git/trees/", { truncated: false, tree: wasThere });
  await ownExhibit(page);
  await toGitHub(page);
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Address of the repository").fill("https://github.com/e2e-tester/rosettes");
  await dialog.getByLabel("Access token").fill("not-a-real-token");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  const notice = dialog.locator("[data-history-gone]");
  await expect(notice).toContainText("What this publish took off your site, such as a note, an earlier version or the old name of a file, is still in the repository's history on GitHub. Anyone can read it there if the repository is public.", { timeout: 60_000 });
  await expect(notice.getByRole("link", { name: "How to remove it" })).toHaveAttribute("href", /^https:\/\/docs\.github\.com\/.*removing-sensitive-data-from-a-repository$/);
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
});

test("with GitHub Pages off, one step is left: on the result, and at the next visit until the address answers", async ({ page }) => {
  await fakeGitHub(page).then((github) => github.release());
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  await page.route("https://api.github.com/repos/e2e-tester/rosettes/pages", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 403, headers: cors, json: {} }) : route.fallback());
  let answers = 404;
  await page.route(`${SITE}**`, (route) => route.fulfill({ status: answers, headers: cors, body: "" }));
  await ownExhibit(page);
  const dialog = await toGitHub(page);
  await dialog.getByLabel("Address of the repository").fill("https://github.com/e2e-tester/rosettes");
  await dialog.getByLabel("Access token").fill("not-a-real-token");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(dialog.getByRole("heading", { level: 2, name: "One step is left on GitHub" })).toBeVisible({ timeout: 60_000 });
  const settings = dialog.getByRole("link", { name: "Settings, then Pages" });
  await expect(settings).toHaveAttribute("href", "https://github.com/e2e-tester/rosettes/settings/pages");
  await dialog.getByRole("button", { name: "Done" }).click();

  await page.reload();
  await openPublish(page);
  await expect(dialog.getByText(/Your site is at/)).toHaveCount(0);
  await expect(dialog.getByText("One step is left before your site is there.")).toBeVisible();
  await expect(settings).toBeVisible();

  // The person did the step, and comes back to this window.
  answers = 200;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(dialog.getByText(/Your site is at/)).toBeVisible();
  await expect(settings).toHaveCount(0);
  answers = 404; // a site that answered once is not asked again
  await page.reload();
  await openPublish(page);
  await expect(dialog.getByText(/Your site is at/)).toBeVisible();
});
