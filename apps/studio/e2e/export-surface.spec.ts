import { test, expect, type Page } from "@playwright/test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { forkExample } from "./fork-example.js";
import { chooseFolder } from "./from-computer.js";
import { outputFolder } from "./output-folder.js";
import { openExport, openPlaces, toCopies } from "./exhibit-pages.js";

// The export surface (Archie-c367) — driven, because the thing under test is prop WIRING and hit
// targets, which svelte-check is structurally blind to (.claude/rules/two-typescript-compilers.md:
// a prop can be typed and not bound, and nothing static complains).
//
// The claims:
//   1. the probe's recommendation arrives PRE-SELECTED, and it is a destination that actually fits;
//   2. an unavailable destination is GREYED WITH ITS REASON and is NEVER silently swapped — the
//      centrepiece, and the one red-greened by forcing `showDirectoryPicker` away;
//   3. the quality question is asked ONLY where its answer changes something (Q-15);
//   4. the embed snippet is on the success panel, where a URL exists — and nowhere earlier;
//   5. "Deposit a copy" produces a real BagIt bag, and the panel says what it is.
//
// The fixture is the same one publish-empty.spec.ts uses: fork a seeded example with "Keep a copy",
// which is the only way to get a publishable library without inventing one.

const IDENTITY_KEY = "archie.displayName.v1";

test.setTimeout(90_000);

/** A person who gave a name, so the working copy does not ask for one. */
async function seedIdentity(page: Page) {
  await page.addInitScript((key) => {
    try { localStorage.setItem(key, "E2E Tester"); } catch { /* private mode */ }
  }, IDENTITY_KEY);
}

/** Remove the folder picker BEFORE any script runs, so `folderSinkSupported()` is false — the
 *  Firefox/Safari condition, reproduced in Chromium. This is the injection the greyed-row test
 *  red-greens against. */
async function removeFolderPicker(page: Page) {
  await page.addInitScript(() => {
    // @ts-expect-error non-optional in the lib types, deletable at runtime.
    delete window.showDirectoryPicker;
  });
}

/** Fork the seeded example into a real, publishable library and open the Publish surface on it. */
async function openPublishOnAFork(page: Page) {
  await forkExample(page);
  return openPlaces(page);
}

test("the probe's recommendation arrives pre-selected, on a destination that fits", async ({ page }) => {
  await seedIdentity(page);
  // The destinations are here because the fork gave the library an exhibit of its own. With examples only,
  // publish-empty.spec.ts shows the refusal in their place.
  const dialog = await openPublishOnAFork(page);

  // The list itself: every SITE destination, always. Three, not four — the `.archie.zip` is an
  // artifact rather than a home (Q-15) and has moved to the export menu; the zip row is asserted
  // there instead. `toHaveCount` waits, so this cannot read 0 against an un-rendered surface
  // (.claude/rules/playwright-count-does-not-wait.md).
  await expect(dialog.locator("[data-destination]")).toHaveCount(3);
  await expect(dialog.locator('[data-destination="zip"]')).toHaveCount(0);

  // Exactly one row carries the Recommended badge, and it is the checked one. Keyed on the badge
  // rather than on a position, so re-ordering the list cannot make this pass by accident.
  const recommended = dialog.locator("[data-destination]").filter({ hasText: "Recommended" });
  await expect(recommended).toHaveCount(1);
  await expect(recommended.getByRole("radio")).toBeChecked();
  // A pre-selected row that does not fit would be the silent swap wearing a different hat.
  await expect(recommended).toHaveAttribute("data-available", "true");

  // And the recommendation is explained in the author's own numbers, not just badged.
  await expect(dialog.locator(".rec-why")).not.toBeEmpty();

  // The button says what comes next, because "Publish" here read as "send it now".
  await expect(dialog.getByRole("button", { name: "Next", exact: true })).toBeEnabled();
  await dialog.locator('[data-destination="folder"]').getByRole("radio").check();
  await expect(dialog.getByRole("button", { name: "Choose a folder…" })).toBeEnabled();

  // The quality is one line with the choice that Archie made, and both choices are behind it.
  const quality = dialog.locator("details.quality");
  await expect(quality.locator("summary")).toHaveText(/^Web quality/); // at full quality this picture is cut into many small files
  const full = quality.getByRole("radio", { name: /^Full quality/ });
  await expect(full).toBeHidden();
  await quality.locator("summary").click();
  await full.check();
  await expect(quality.locator("summary")).toHaveText(/^Full quality/);
});

test("an unavailable destination is greyed WITH ITS REASON, and nothing is swapped in for it", async ({ page }) => {
  // THE CENTREPIECE. Before this ticket, a browser with no folder picker turned "to a local folder"
  // into a silent .zip download — two buttons, one artifact, no explanation. Red-green: with
  // `showDirectoryPicker` present this test cannot fail (the rows are available), which is exactly
  // why the injection is the setup rather than an afterthought.
  await seedIdentity(page);
  await removeFolderPicker(page);
  // ALSO remove the OS save picker, and this is not incidental. The "no file was quietly produced"
  // assertion below is only capable of failing if a swap would land on a sink Playwright can
  // intercept. Measured 2026-07-27 while red-greening this: with the historical defect injected AND
  // `showSaveFilePicker` left in place, the swapped zip save opened the OS picker, hung, emitted no
  // download event — and the assertion passed against the defect. With the picker removed the same
  // injection produced `["archie-library.archie.zip"]` and the assertion went red. A probe that
  // cannot examine a non-empty subject has not measured anything.
  await page.addInitScript(() => {
    // @ts-expect-error non-optional in the lib types, deletable at runtime.
    delete window.showSaveFilePicker;
  });

  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));

  const dialog = await openPublishOnAFork(page);
  await expect(dialog.locator("[data-destination]")).toHaveCount(3);

  for (const id of ["folder", "object-storage"]) {
    const row = dialog.locator(`[data-destination="${id}"]`);
    // STILL DRAWN. The failure this guards against is a row that quietly disappears.
    await expect(row).toBeVisible();
    await expect(row).toHaveAttribute("data-available", "false");
    // Not selectable — a disabled radio, not a live one that then does something else.
    await expect(row.getByRole("radio")).toBeDisabled();
    // AND IT SAYS WHY, in words the author can act on (Archie-c85f's desktop-or-Chrome reason).
    await expect(row.locator(".d-reason")).toContainText(/desktop app or Chrome/i);
  }

  // Nothing was substituted: no download fired, and the checked row is not one of the two refusals.
  expect(downloads, "an unavailable destination must not quietly produce a file").toEqual([]);
  const checked = dialog.locator("[data-destination]").filter({ has: page.locator("input:checked") });
  await expect(checked).toHaveCount(1);
  await expect(checked).toHaveAttribute("data-available", "true");

  // Clicking the greyed row's label changes nothing — the selection stays where it was.
  const before = await checked.getAttribute("data-destination");
  await dialog.locator('[data-destination="folder"]').click({ force: true });
  await expect(dialog.locator("[data-destination]").filter({ has: page.locator("input:checked") }))
    .toHaveAttribute("data-destination", before!);
  expect(downloads).toEqual([]);
});

test("a person who does not want a GitHub account is two presses away from a file to send", async ({ page }) => {
  await seedIdentity(page);
  const dialog = await openPublishOnAFork(page);
  await dialog.getByRole("button", { name: "Next", exact: true }).click();
  await dialog.getByRole("button", { name: "Choose another way", exact: true }).click();
  await dialog.getByRole("button", { name: /^Give it to somebody/ }).click();
  await expect(dialog.locator('[data-export="single-file"]')).toBeEnabled();
  // Only the copies for another person: a deposit copy is something to keep.
  await expect(dialog.locator('[data-export="deposit"]')).toHaveCount(0);
});

test("a backup is Studio's own save", async ({ page }) => {
  await seedIdentity(page);
  await removeFolderPicker(page); // Save then asks for a file name, in a dialog that can be seen here
  await openPublishOnAFork(page);
  const dialog = page.getByRole("dialog", { name: "Publish" });
  await dialog.getByRole("button", { name: "Back" }).click();
  await dialog.getByRole("button", { name: /^Keep a copy/ }).click();
  await expect(dialog.locator("[data-export]")).toHaveCount(2);
  await dialog.locator('[data-export="save"]').click();
  await expect(page.getByRole("dialog", { name: "Save your library" })).toBeVisible();
  await expect(dialog).toHaveCount(0);
});

test("the embed snippet waits for a URL on the success panel, and a deposit copy is a real BagIt bag", async ({ page }) => {
  // The decided placement (Archie-c367, 2026-07-27): the snippet is meaningless until a URL exists.
  // The negative half is the load-bearing one — a snippet that also sat on the chooser would make the
  // move a no-op, and this test would pass either way without it.
  await seedIdentity(page);
  // Remove the OS save picker so the zip save takes the OPFS-staged sink, which ends in an
  // `<a download>` anchor — the only sink Playwright's download API can intercept (same reasoning as
  // loop.spec.ts's `installInit`). The FOLDER picker is deliberately left in place here, so this test
  // runs against the fully-available option set.
  await page.addInitScript(() => {
    // @ts-expect-error non-optional in the lib types, deletable at runtime.
    delete window.showSaveFilePicker;
  });

  const dialog = await openPublishOnAFork(page);
  await expect(dialog.getByRole("button", { name: /Put an exhibit inside another page/i })).toHaveCount(0);
  await expect(dialog.locator("pre.cmd")).toHaveCount(0);

  // Reach the success panel through the zip destination's own success screen instead of the GitHub
  // wizard (which needs a network push): the .archie.zip has no address, so its panel carries the
  // ?src= share form — the snippet appears the moment a URL is supplied there, which is the same
  // "a URL exists first" rule stated in the other direction.
  // The zip is reached through the EXPORT MENU now (Q-15) — it is an artifact you carry away, not a
  // home the library keeps. Two clicks, and the navigation doubles as the menu's wiring proof.
  await toCopies(dialog);
  await dialog.locator('[data-export="zip"]').click();
  await expect(dialog.getByRole("heading", { name: /share a working copy/i })).toBeVisible();

  const [download] = await Promise.all([
    page.waitForEvent("download"),
    dialog.getByRole("button", { name: "Save copy" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.archie\.zip$/);

  const url = dialog.getByRole("textbox", { name: /Public URL of the uploaded/i });
  await expect(url).toBeVisible();
  // No URL yet ⇒ no snippet. That IS the rule.
  await expect(dialog.locator("pre.cmd")).toHaveCount(0);

  await url.fill("https://example.org/my-library.archie.zip");
  // Three blocks appear together: the share link, the web-component embed, and the iframe fallback.
  // Asserted on `pre.cmd` rather than on the raw text, because a <pre><code> nest matches a text
  // locator twice and the count would then be measuring the markup, not the feature.
  await expect(dialog.locator("pre.cmd").filter({ hasText: "<iframe" })).toHaveCount(1);
  await expect(dialog.locator("pre.cmd").filter({ hasText: "<archie-viewer" })).toHaveCount(1);
  await expect(dialog.locator("pre.cmd")).toHaveCount(3);
  // The share link and the iframe that wraps it carry the typed URL percent-encoded; the component takes it raw.
  await expect(dialog.locator("pre.cmd").filter({ hasText: "example.org%2Fmy-library" })).toHaveCount(2);

  // The deposit bag, from the header's own way into the export menu. `ondeposit` is a prop, and a prop can
  // be typed and not bound with every gate green (.claude/rules/two-typescript-compilers.md), so this
  // drives the control and reads the artifact.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openExport(page);
  await expect(dialog.getByRole("heading", { name: /export a copy/i })).toBeVisible();

  // Addressed by `data-export`, not by accessible name: the button's name is its title AND its
  // description, so an anchored name match cannot hit it and an unanchored one would also match the
  // success panel's prose.
  const deposit = dialog.locator('[data-export="deposit"]');
  await expect(deposit).toBeVisible();

  const [bag] = await Promise.all([page.waitForEvent("download"), deposit.click()]);
  // A bag is NOT an .archie.zip — naming it one would invite feeding it back to Archie's importer,
  // which has no marker to find in it (see `saveBagZip`).
  expect(bag.suggestedFilename()).toMatch(/-bag\.zip$/);

  // MEASURE THE ARTIFACT, not the exit code (.claude/rules/two-typescript-compilers.md). A .zip with
  // the right name is not a bag; RFC 8493 wants `bagit.txt`, the payload under `data/`, and a
  // checksum line per payload file.
  const dir = outputFolder("bag");
  const zipPath = join(dir, "deposit.zip");
  await bag.saveAs(zipPath);
  const listing = execFileSync("unzip", ["-Z1", zipPath], { encoding: "utf8" }).split("\n").filter(Boolean);

  expect(listing, "a bag declares itself with bagit.txt").toContain("bagit.txt");
  expect(listing).toContain("bag-info.txt");
  expect(listing).toContain("manifest-sha256.txt");
  expect(listing.filter((e) => e.startsWith("data/")).length, "the payload lives under data/").toBeGreaterThan(0);
  // Every payload file has a checksum line, and every checksum line names a payload file. A manifest
  // that lists fewer files than the bag carries is exactly what `bagit.py --validate` refuses.
  execFileSync("unzip", ["-o", "-qq", zipPath, "manifest-sha256.txt", "-d", dir]);
  const manifest = readFileSync(join(dir, "manifest-sha256.txt"), "utf8").trim().split("\n").filter(Boolean);
  const hashed = new Set(manifest.map((l) => l.split(/\s+/).slice(1).join(" ")));
  const payload = listing.filter((e) => e.startsWith("data/") && !e.endsWith("/"));
  expect([...hashed].sort()).toEqual([...payload].sort());
  expect(manifest.every((l) => /^[0-9a-f]{64}\s/.test(l)), "each line is a SHA-256 then a path").toBe(true);
  for (const line of manifest) {
    const [expected, ...parts] = line.trim().split(/\s+/);
    const path = parts.join(" ");
    const bytes = execFileSync("unzip", ["-p", zipPath, path]);
    expect(createHash("sha256").update(bytes).digest("hex"), `checksum for ${path}`).toBe(expected);
  }

  await expect(dialog.getByText("It holds earlier versions and deleted notes too, and an archive may make them public.")).toBeVisible();
  // And the panel names the layout and the checksum, because "a deposit copy" alone does not tell an
  // author what a repository will do with it.
  await expect(dialog.getByRole("heading", { name: /deposit copy is saved/i })).toBeVisible();
  await expect(dialog.getByText(/BagIt bag/)).toBeVisible();
  await expect(dialog.getByText(/manifest-sha256\.txt/)).toBeVisible();
});

test("in a large library, Export and Save keep their button in view, and one exhibit takes a filter and a tick", async ({ page }, info) => {
  await seedIdentity(page);
  await removeFolderPicker(page);
  await page.addInitScript(() => {
    // @ts-expect-error non-optional in the lib types, deletable at runtime.
    delete window.showSaveFilePicker;
  });
  await page.setViewportSize({ width: 390, height: 700 });
  const folder = info.outputPath("archive");
  for (let i = 1; i <= 12; i++) {
    const dir = join(folder, i === 7 ? "Harbour Maps" : `Album ${String(i).padStart(2, "0")}`);
    mkdirSync(dir, { recursive: true });
    cpSync(resolve(process.cwd(), "public/voynich/script.jpg"), join(dir, `scan-${i}.jpg`));
  }
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await page.getByText("From this computer", { exact: true }).click();
  await page.getByLabel("Choose a folder of media").setInputFiles(folder);
  await page.getByRole("button", { name: /^Create \d+ exhibits$/ }).click();
  await page.locator("button.card").filter({ hasText: "Album 01" }).first().click({ timeout: 30_000 });
  await page.getByRole("button", { name: /^1 scan-1\b/ }).click();

  await page.getByRole("button", { name: "More", exact: true }).click(); // a phone
  await openExport(page);
  await page.locator('[data-export="zip"]').click();
  const dialog = page.getByRole("dialog");
  const saveCopy = dialog.getByRole("button", { name: "Save copy" });
  await expect(saveCopy).toBeInViewport({ ratio: 1 });
  await expect(dialog.getByText("All 12 exhibits", { exact: true })).toBeVisible();

  await dialog.getByText("Choose exhibits", { exact: true }).click();
  const filter = dialog.getByRole("textbox", { name: "Filter exhibits by title" });
  const row = (name: string) => dialog.getByRole("checkbox", { name, exact: true });
  await filter.fill("harbour");
  await expect(row("Album 01")).toHaveCount(0);
  // Select none also clears the rows that the filter hides; Select all takes only the rows it shows.
  await dialog.getByRole("button", { name: "Select none", exact: true }).click();
  await expect(dialog.getByText("0 of 12 exhibits", { exact: true })).toBeVisible();
  await expect(saveCopy).toBeDisabled();
  await dialog.getByRole("button", { name: "Select all (1)", exact: true }).click();
  await filter.fill("");
  await expect(dialog.getByText("1 of 12 exhibits", { exact: true })).toBeVisible();
  await expect(row("Harbour Maps")).toBeChecked();
  await expect(row("Album 01")).not.toBeChecked();
  await expect(saveCopy).toBeInViewport({ ratio: 1 });
  const [copy] = await Promise.all([page.waitForEvent("download"), saveCopy.click()]);
  const listing = execFileSync("unzip", ["-Z1", await copy.path()], { encoding: "utf8" });
  expect(listing).toContain("harbour-maps");
  expect(listing).not.toContain("album-01");
  await page.keyboard.press("Escape");

  await page.keyboard.press("Control+s");
  const save = dialog.getByRole("button", { name: "Save", exact: true });
  await dialog.getByText("Choose exhibits", { exact: true }).click();
  await row("Album 02").uncheck();
  // The one place that says a partial file replaces the library: in view with the button, not below the list.
  await expect(dialog.getByText(/opening it later replaces your library/)).toBeInViewport({ ratio: 1 });
  await expect(save).toBeInViewport({ ratio: 1 });
});

test("the Save dialog keeps the typed name and the unticked exhibits when an import adds an exhibit", async ({ page }, info) => {
  await seedIdentity(page);
  await removeFolderPicker(page);
  await page.addInitScript(() => {
    // @ts-expect-error non-optional in the lib types, deletable at runtime.
    delete window.showSaveFilePicker;
    // An import first reads the head of each photo. The test holds the last one there, before its exhibit is made.
    const w = window as any, released = new Promise<void>((resolve) => { w.letImportGo = resolve; });
    const { slice } = File.prototype;
    File.prototype.slice = function (...args) {
      const part = slice.apply(this, args);
      if (this.name === "leaf-10.jpg") { w.importWaits = true; const read = part.arrayBuffer.bind(part); part.arrayBuffer = async () => { await released; return read(); }; }
      return part;
    };
  });
  const folder = info.outputPath("archive"), last = info.outputPath("later", "Album 10");
  for (let i = 1; i <= 10; i++) { // more than 8, so that the list has Select none
    const n = String(i).padStart(2, "0"), dir = i === 10 ? last : join(folder, `Album ${n}`);
    mkdirSync(dir, { recursive: true });
    cpSync(resolve(process.cwd(), "public/voynich/script.jpg"), join(dir, `leaf-${n}.jpg`));
  }
  await page.goto("/studio/");
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, folder);
  await page.getByRole("button", { name: /^Create \d+ exhibits$/ }).click();
  await expect(page.getByText("Added 9 files to 9 exhibits.")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFolder(page, last);
  await page.getByRole("button", { name: "Create exhibit", exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).importWaits), { timeout: 30_000 }).toBe(true);

  await page.keyboard.press("Control+s");
  const dialog = page.getByRole("dialog", { name: "Save your library" });
  const name = dialog.getByRole("textbox", { name: /^File name/ });
  await expect(dialog.getByText("All 9 exhibits", { exact: true })).toBeVisible();
  await name.fill("for-the-museum");
  await dialog.getByText("Choose exhibits", { exact: true }).click();
  await dialog.getByRole("button", { name: "Select none", exact: true }).click();
  await dialog.getByRole("checkbox", { name: "Album 02", exact: true }).check();

  await page.evaluate(() => (window as any).letImportGo());
  // The new exhibit is in, as every exhibit is at the start. The others stay as the person left them.
  await expect(dialog.getByRole("checkbox", { name: "Album 10", exact: true })).toBeChecked();
  await expect(dialog.getByText("2 of 10 exhibits", { exact: true })).toBeVisible();
  await expect(name).toHaveValue("for-the-museum");

  const [file] = await Promise.all([page.waitForEvent("download"), dialog.getByRole("button", { name: "Save", exact: true }).click()]);
  expect(file.suggestedFilename()).toBe("for-the-museum.archie.zip");
  const listing = execFileSync("unzip", ["-Z1", await file.path()], { encoding: "utf8" });
  expect(listing).toContain("album-02");
  expect(listing).toContain("album-10");
  expect(listing).not.toContain("album-01");
});
