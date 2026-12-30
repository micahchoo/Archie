// Another address for an exhibit, and items that go to another exhibit: from the page to the store and back. What the store
// does at each write is in src/move-content.test.ts.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { chooseFiles } from "./from-computer.js";
import { openOwnedOverview } from "./owned-overview.js";
import { folderOnSlowDisk, folderWaits, slow } from "./slow-folder.js";
import { readStored } from "./stored-text.js";

const shot = async (page: Page, name: string) => {
  if (process.env.SHOT) for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${process.env.SHOT}/${name}-${width}.png` });
  }
};
/** What is stored of the author's own exhibits: the items in their order, and the notes by the item that they are on. */
const stored = (page: Page) => readStored(() => page.evaluate(async () => {
  const store = await import("/studio/src/store.ts" as string);
  const own = (await store.loadLibraryMeta()).exhibits.filter((e: any) => e.seedVersion === undefined);
  const all: Record<string, { items: string[]; notes: Record<string, number> }> = {};
  for (const e of own) {
    const dir = await store.openExhibitAnnotationsDir(e.slug), notes: Record<string, number> = {};
    for await (const entry of (await dir.getDirectory("history").catch(() => null))?.entries() ?? []) {
      if (entry.name === "index.json") continue;
      const page = JSON.parse(new TextDecoder().decode(await (await (await dir.getDirectory("history")).getFile(entry.name)).readable()));
      const target = page.items.at(-1).target, at = typeof target === "string" ? target : target.source;
      const key = at.split("/").slice(3).join("/");
      notes[key] = (notes[key] ?? 0) + 1;
    }
    all[e.slug] = { items: e.objects.map((o: any) => o.id), notes };
  }
  return all;
}));
/** Undo with the keys. While things move, the page is inert and takes no key, and it shows the new state a moment before that
 *  ends. A person is not so fast. */
async function undoByKey(page: Page) {
  await expect(page.locator("body[inert]")).toHaveCount(0);
  await page.locator("body").press("Control+z");
}
/** Is there a file left at this address? */
const files = (page: Page, slug: string) => readStored(() => page.evaluate(async (slug) => {
  const store = await import("/studio/src/store.ts" as string);
  return (await store.storedAddresses(slug)).has(slug);
}, slug));
const COPY = "voynich-rosettes-copy";
/** Shown, and not only stored: each note that is stored for the open exhibit is counted on its page. */
const notesShown = (page: Page) => page.getByRole("link", { name: /^Notes/ }).or(page.getByRole("button", { name: /^Notes/ })).first().innerText().then((t) => Number(/\d+/.exec(t)?.[0] ?? 0));

test.beforeEach(async ({ page }) => { await openOwnedOverview(page); });

test("an exhibit gets another address, keeps its notes, and Undo gives the first one back", async ({ page }) => {
  await expect.poll(async () => Object.values((await stored(page))[COPY]?.notes ?? {}).length).toBeGreaterThan(0);
  const before = await stored(page), count = await notesShown(page);
  await page.goto(`/studio/#/${COPY}/about`);
  const address = page.getByRole("textbox", { name: "Address" });
  await expect(address).toHaveValue(COPY);
  await shot(page, "about");
  await address.fill("My Letters!");
  await expect(page.getByText("links to it stop working")).toBeVisible();
  await address.scrollIntoViewIfNeeded();
  await shot(page, "about-changed");
  expect(await stored(page)).toEqual(before); // nothing before the button
  await address.fill("voynich-rosettes");
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "has this address" })).toBeVisible();
  await address.fill("My Letters!");
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(page).toHaveURL(/#\/my-letters\/about$/);
  await expect(address).toHaveValue("my-letters");
  await expect(page.getByText("Changed the address of")).toBeVisible();
  await shot(page, "about-done");
  const after = await stored(page);
  expect(after).toEqual({ "my-letters": { items: before[COPY]!.items, notes: Object.fromEntries(Object.entries(before[COPY]!.notes).map(([at, n]) => [at.replace(COPY, "my-letters"), n])) } });
  expect(await files(page, COPY)).toBe(false);

  await page.reload();
  await expect(address).toHaveValue("my-letters");
  await page.goto(`/studio/#/${COPY}`); // an old bookmark
  await expect(page).toHaveURL(/#\/my-letters$/);
  await expect.poll(() => notesShown(page)).toBe(count);

  await page.goto("/studio/#/my-letters/about");
  await address.fill("post");
  await address.press("Enter");
  await expect(page).toHaveURL(/#\/post\/about$/);
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(page).toHaveURL(/#\/my-letters\/about$/);
  await expect.poll(() => stored(page)).toEqual(after);
  await page.reload();
  await expect(address).toHaveValue("my-letters");
  await expect.poll(() => notesShown(page)).toBe(count);
});

async function choose(page: Page, items: number | "all") {
  await page.getByRole("button", { name: "Select", exact: true }).click();
  if (items === "all") await page.getByRole("button", { name: /^Select all/ }).click();
  else await page.locator("[data-plate-id]").nth(items).click();
  await page.getByRole("button", { name: "More for the selected items" }).click();
  await page.getByRole("menuitem", { name: "Move to another exhibit…" }).click();
}

test("one item goes to a new exhibit with its notes, and Undo takes the new exhibit away again", async ({ page }) => {
  await expect.poll(async () => Object.values((await stored(page))[COPY]?.notes ?? {}).length).toBeGreaterThan(0);
  const before = await stored(page), { items, notes } = before[COPY]!, count = await notesShown(page);
  const one = items.findIndex((id) => notes[`${COPY}/canvas/${id}`]), id = items[one]!;
  await choose(page, one);
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Move 1 item" })).toBeVisible();
  await dialog.getByRole("textbox").fill("Loose pages");
  await shot(page, "dialog");
  await dialog.getByRole("button", { name: "Move 1 item" }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(`[data-plate-id="${id}"]`)).toHaveCount(0);
  await expect(page.getByText(/^Moved “.*” to “Loose pages”\.$/)).toBeVisible();
  await shot(page, "moved");
  const after = await stored(page);
  expect(after["loose-pages"]).toEqual({ items: [id], notes: { [`loose-pages/canvas/${id}`]: notes[`${COPY}/canvas/${id}`] } });
  expect(after[COPY]!.items).toEqual(items.filter((o) => o !== id));

  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(page.locator(`[data-plate-id="${id}"]`)).toBeVisible();
  await expect.poll(() => stored(page)).toEqual(before);
  await page.reload();
  await expect(page.locator(`[data-plate-id="${id}"]`)).toBeVisible();
  await expect.poll(() => notesShown(page)).toBe(count);
  expect(await stored(page)).toEqual(before);
});

test("while the linked folder still gets a change, a move and a new address wait and go on by themselves; Cancel stops them", async ({ page }) => {
  await page.evaluate(folderOnSlowDisk);
  await page.keyboard.press("Control+s");
  await expect(page.getByText("Saved · folder “chosen”")).toBeVisible({ timeout: 60_000 });
  const before = await stored(page), { items } = before[COPY]!, id = items[0]!;
  await page.goto(`/studio/#/${COPY}/about`);
  await page.getByRole("textbox", { name: "Title" }).fill("Rosettes, again");
  await slow(page, true);
  await page.getByRole("textbox", { name: "Title" }).blur();
  await folderWaits(page);

  const address = page.getByRole("textbox", { name: "Address" }), waits = page.getByText("This goes on by itself");
  await address.fill("post");
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(waits).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(waits).toHaveCount(0);
  await expect(address).toHaveValue("post");
  await expect(address).toBeFocused();
  await page.goto(`/studio/#/${COPY}`);
  await choose(page, 0);
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("textbox").fill("Loose pages");
  await dialog.getByRole("button", { name: "Move 1 item" }).click();
  await expect(waits).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "More for the selected items" }).click(); // the item is still chosen
  await page.getByRole("menuitem", { name: "Move to another exhibit…" }).click();
  await dialog.getByRole("textbox").fill("Loose pages");
  await dialog.getByRole("button", { name: "Move 1 item" }).click();
  await expect(waits).toBeVisible();
  expect(await stored(page)).toEqual(before);
  await slow(page, false);
  await expect(dialog).toHaveCount(0, { timeout: 30_000 });
  expect((await stored(page))["loose-pages"]!.items).toEqual([id]);
  await page.getByRole("button", { name: "Undo", exact: true }).first().click(); // at once: the folder still gets the move
  await expect.poll(() => stored(page), { timeout: 60_000 }).toEqual(before);
});

const picture = readFileSync(resolve(process.cwd(), "public/voynich/script.jpg"));
test("many items go to an exhibit that is there, in their order; Undo puts each back in its place", async ({ page }) => {
  await page.getByRole("button", { name: "Add media" }).click();
  await chooseFiles(page, ["a", "b", "c"].map((name) => ({ name: `${name}.jpg`, mimeType: "image/jpeg", buffer: picture })));
  await page.getByRole("button", { name: /^Add .*to exhibit$/ }).click();
  const plates = page.locator("[data-plate-id]");
  await expect(plates).toHaveCount(4, { timeout: 20_000 });
  await expect.poll(async () => (await stored(page))[COPY]?.items.length).toBe(4);
  const { items } = (await stored(page))[COPY]!;
  await choose(page, 1);
  await page.getByRole("dialog").getByRole("textbox").fill("Loose pages");
  await page.getByRole("dialog").getByRole("button", { name: "Move 1 item" }).click();
  await expect(plates).toHaveCount(3);
  const between = await stored(page);
  expect(between[COPY]!.items).toEqual([items[0], items[2], items[3]]);

  await choose(page, "all");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "To" }).selectOption({ label: "Loose pages" });
  await shot(page, "dialog-many");
  await dialog.getByRole("button", { name: "Move 3 items" }).click();
  await expect(page.getByText("Moved 3 items to “Loose pages”.")).toBeVisible();
  await expect(plates).toHaveCount(0);
  const after = await stored(page);
  expect(after["loose-pages"]!.items).toEqual([items[1], items[0], items[2], items[3]]);
  expect(Object.values(after["loose-pages"]!.notes)).toEqual(Object.values(between[COPY]!.notes));
  await page.reload();
  await page.goto(`/studio/#/${COPY}/o/${encodeURIComponent(items[2]!)}`); // an old bookmark of an item
  await expect(page).toHaveURL(/#\/loose-pages\/o\//);
  await expect(page.getByLabel("This item and its notes")).toBeVisible();

  await page.goto("/studio/#/loose-pages");
  await choose(page, "all");
  await page.getByRole("dialog").getByRole("combobox", { name: "To" }).selectOption({ label: "The Rosettes (copy)" });
  await page.getByRole("dialog").getByRole("button", { name: "Move 4 items" }).click();
  await expect(plates).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).first().click();
  await expect(plates).toHaveCount(4);
  await expect.poll(() => stored(page)).toEqual(after);
  await page.reload();
  await expect(plates).toHaveCount(4);
  for (let i = 0; i < 4; i++) await expect(plates.nth(i).locator("img")).not.toHaveJSProperty("naturalWidth", 0);
});

test("an item is turned, goes to another exhibit, is turned there too, and comes back as it stands", async ({ page }) => {
  await page.getByRole("button", { name: "Add media" }).click();
  await chooseFiles(page, [{ name: "a.jpg", mimeType: "image/jpeg", buffer: picture }]);
  await page.getByRole("button", { name: /^Add .*to exhibit$/ }).click();
  const plates = page.locator("[data-plate-id]");
  await expect(plates).toHaveCount(2, { timeout: 20_000 });
  const id = (await plates.nth(1).getAttribute("data-plate-id"))!;
  /** Where the item is, how often it was turned, and if its picture is there and has the size that the item says. */
  const stands = () => readStored(() => page.evaluate(async (id) => {
    const store = await import("/studio/src/store.ts" as string);
    const e = (await store.loadLibraryMeta()).exhibits.find((e: any) => e.seedVersion === undefined && e.objects.some((o: any) => o.id === id));
    const o = e.objects.find((o: any) => o.id === id), file = await store.readAssetBlob(e.slug, o.source.slice("/assets/".length));
    const { width, height } = await createImageBitmap(file);
    return `${e.slug} ${o.turned ?? 0} ${width === o.width && height === o.height}`;
  }, id));
  const turn = async (slug: string) => {
    await page.goto(`/studio/#/${slug}/o/${encodeURIComponent(id)}`);
    await page.getByRole("button", { name: "Turn right" }).click();
    await expect(page.getByText("Turned “a” to the right.", { exact: true })).toBeVisible();
  };
  await turn(COPY);
  await page.goto(`/studio/#/${COPY}`);
  await choose(page, 1);
  await page.getByRole("dialog").getByRole("textbox").fill("Loose pages");
  await page.getByRole("dialog").getByRole("button", { name: "Move 1 item" }).click();
  await expect(plates).toHaveCount(1);
  expect(await stands()).toBe("loose-pages 1 true");
  await turn("loose-pages");
  await expect.poll(stands).toBe("loose-pages 2 true");
  await page.goto("/studio/#/");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toHaveCount(0); // the turn is newer than the move
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(stands).toBe(`${COPY} 2 true`);
  await page.reload();
  await page.goto(`/studio/#/${COPY}`);
  await expect(plates).toHaveCount(2);
  await expect(plates.nth(1).locator("img")).not.toHaveJSProperty("naturalWidth", 0);
  expect(await stands()).toBe(`${COPY} 2 true`);
});

test("after the Undo of a move, or of another address, the turn before it can be taken back too", async ({ page }) => {
  await page.getByRole("button", { name: "Add media" }).click();
  await chooseFiles(page, [{ name: "a.jpg", mimeType: "image/jpeg", buffer: picture }]);
  await page.getByRole("button", { name: /^Add .*to exhibit$/ }).click();
  const plates = page.locator("[data-plate-id]");
  await expect(plates).toHaveCount(2, { timeout: 20_000 });
  const id = (await plates.nth(1).getAttribute("data-plate-id"))!;
  /** Where the item is, how often it was turned, and if its picture is there. */
  const stands = () => readStored(() => page.evaluate(async (id) => {
    const store = await import("/studio/src/store.ts" as string);
    const e = (await store.loadLibraryMeta()).exhibits.find((e: any) => e.seedVersion === undefined && e.objects.some((o: any) => o.id === id));
    const o = e.objects.find((o: any) => o.id === id);
    return `${e.slug} ${o.turned ?? 0} ${await store.readAssetBlob(e.slug, o.source.slice("/assets/".length)) !== null}`;
  }, id));
  const undo = page.getByRole("button", { name: "Undo", exact: true }).first();
  const turn = async () => {
    await page.goto(`/studio/#/${COPY}/o/${encodeURIComponent(id)}`);
    await page.getByRole("button", { name: "Turn right" }).click();
    await expect(page.getByText("Turned “a” to the right.", { exact: true })).toBeVisible();
    await expect.poll(stands).toBe(`${COPY} 1 true`);
    await page.goto(`/studio/#/${COPY}`);
  };
  await turn();
  await choose(page, 1);
  await page.getByRole("dialog").getByRole("textbox").fill("Loose pages");
  await page.getByRole("dialog").getByRole("button", { name: "Move 1 item" }).click();
  await expect(plates).toHaveCount(1);
  await undo.click();
  await expect(plates).toHaveCount(2);
  await undoByKey(page);
  await expect.poll(stands).toBe(`${COPY} 0 true`);

  await turn();
  await page.goto(`/studio/#/${COPY}/about`);
  await page.getByRole("textbox", { name: "Address" }).fill("my-letters");
  await page.getByRole("button", { name: "Change address" }).click();
  await expect.poll(stands).toBe("my-letters 1 true");
  await undo.click();
  await expect.poll(stands).toBe(`${COPY} 1 true`);
  await expect(page).toHaveURL(new RegExp(`#/${COPY}/about$`));
  await page.goto(`/studio/#/${COPY}`);
  await undoByKey(page);
  await expect.poll(stands).toBe(`${COPY} 0 true`);
});

test("who goes to another page while a move still ends gets that page", async ({ page }) => {
  await page.goto(`/studio/#/${COPY}/about`);
  const address = page.getByRole("textbox", { name: "Address" });
  await address.fill("my-letters");
  // The move reads the address of the page, and then the exhibit. The person presses Back between the two.
  await page.evaluate((to) => {
    const replace = history.replaceState.bind(history);
    history.replaceState = (...of) => { replace(...of); if (document.body.inert) { history.replaceState = replace; location.hash = to; } };
  }, "#/my-letters");
  await page.getByRole("button", { name: "Change address" }).click();
  await expect(page).toHaveURL(/#\/my-letters$/);
  await expect(page.locator("[data-plate-id]")).toHaveCount(1);
  await expect(address).toHaveCount(0);
});

test("items chosen in All items go to another exhibit", async ({ page }) => {
  await page.goto("/studio/#/");
  await page.getByRole("button", { name: /^All items/ }).click();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const bar = page.getByRole("toolbar", { name: "Item selection" });
  await bar.getByRole("button", { name: /^Select all/ }).click();
  await bar.getByRole("button", { name: "Move to another exhibit…" }).click();
  await shot(page, "from-all-items");
  const dialog = page.getByRole("dialog", { name: /^Move/ });
  await dialog.getByRole("textbox").fill("Another");
  await dialog.getByRole("button", { name: /^Move/ }).click();
  await expect.poll(async () => Object.values(await stored(page)).map((e) => e.items.length)).toEqual([0, 1]);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(async () => (await stored(page))[COPY]!.items.length).toBe(1);
});
