// A place in percent (Media Fragments URI 1.0, 4.2.2). The canvas engine reads only pixels, and one such note hid all others.
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { libraryMenu, openExport, skipName } from "./exhibit-pages.js";
import { chooseFiles } from "./from-computer.js";
import { CORE_URL } from "./persisted-targets.js";
import { answerReplace, replaceQuestion } from "./replace-answer.js";
import { expectStored, readStored } from "./stored-text.js";

const places = (page: Page) => page.evaluate(async (coreUrl) => {
  const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
  const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug));
  const notes = (await AnnotationSession.load(await openExhibitAnnotationsDir(exhibit.slug), "x")).notes() as { target: { selector: { value: string } }; body: { value: string }[] }[];
  return Object.fromEntries(notes.map((n) => [n.body[0]!.value, n.target.selector.value]));
}, CORE_URL);

const plate = async (page: Page) => Buffer.from(await page.evaluate(async () => {
  const canvas = new OffscreenCanvas(400, 300), ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#dde";
  ctx.fillRect(0, 0, 400, 300);
  return [...new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())];
}));

test("notes in percent come in at their place, and one that is stored already hides no other", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("archie.displayName.v1", "Tester"));
  await page.goto("/studio/");
  const picture = await plate(page);
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, [{ name: "plate.png", mimeType: "image/png", buffer: picture }]);
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await page.getByRole("button", { name: "1 plate", exact: true }).click();
  const canvas = await page.evaluate(() => { const [, slug, , id] = location.hash.slice(1).split("/"); return `https://other.example/${slug}/canvas/${decodeURIComponent(id!)}`; });
  const note = (value: string, place: string) => ({ type: "Annotation", body: [{ type: "TextualBody", value }], target: `${canvas}#xywh=${place}` });
  await page.getByLabel("Add notes from a file", { exact: true }).setInputFiles({ name: "notes.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify([note("in pixels", "40,40,80,60"), note("in percent", "percent:50,50,25,20")])) });
  await expect(page.getByText("Added 2 notes.")).toBeVisible();
  await expect.poll(() => places(page)).toEqual({ "in pixels": "xywh=40,40,80,60", "in percent": "xywh=pixel:200,150,100,60" });

  // As an earlier Archie stored it.
  await page.evaluate(async (coreUrl) => {
    const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
    const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl);
    const exhibit = (await loadLibraryMeta()).exhibits.find((e: { slug: string }) => location.hash.includes(e.slug));
    const dir = await openExhibitAnnotationsDir(exhibit.slug), session = await AnnotationSession.load(dir, () => "x");
    const like = session.notes()[0];
    session.createNote({ target: { ...like.target, selector: { ...like.target.selector, value: "xywh=percent:10,60,20,20" } }, body: [{ type: "TextualBody", value: "stored before", purpose: "commenting" }] });
    await session.save(dir);
  }, CORE_URL);
  await page.reload();
  const list = page.getByRole("list", { name: "Notes on this item" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  const press = async (x: number, y: number) => {
    const at = await page.locator(".a9s-osd-drawinglayer > g").evaluate((g, [x, y]) => { const p = new DOMPoint(x, y).matrixTransform((g as SVGGElement).getScreenCTM()!); return [p.x, p.y] as [number, number]; }, [x, y]);
    await page.mouse.click(...at);
  };
  const words = page.getByRole("textbox", { name: /^(Note|Comment)/ }).first();
  const opens = async (x: number, y: number, name: string) => { await page.waitForTimeout(500); await press(x, y); await expect(words).toHaveValue(name); await page.keyboard.press("Escape"); };
  await expect(page.locator(".a9s-osd-drawinglayer > g")).toBeAttached();
  await opens(80, 85, "in pixels");
  await opens(250, 190, "in percent");
  await opens(80, 210, "stored before");
  await list.getByText("stored before").click();
  await expect(words).toHaveValue("stored before");
  await page.keyboard.press("Escape");
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/percent.png` });

  await page.getByRole("button", { name: "Turn right" }).click();
  await expect(page.getByText("Turned “plate” to the right.")).toBeVisible();
  await expect.poll(() => places(page)).toEqual({ "in pixels": "xywh=200,40,60,80", "in percent": "xywh=pixel:90,200,60,100", "stored before": "xywh=percent:20,10,20,20" });
  await opens(230, 100, "in pixels");

  // The reader, which is the embed too.
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(page.locator("[id^=archie-region-]")).toHaveCount(3);
  const read = page.getByRole("dialog", { name: "Preview" }).getByRole("list", { name: "Notes on this item" });
  await read.getByText("stored before").click();
  await expect(page.locator("archie-viewer .open-note")).toContainText("stored before");
});

/** Item "one" has only a note in percent, item "two" has that and one in pixels, all as an earlier Archie stored them. */
const PERCENT = "xywh=percent:10,60,20,20", PIXELS = "xywh=pixel:200,150,100,60";
const NOTES = { one: [["one in percent", PERCENT]], two: [["two in percent", PERCENT], ["two in pixels", PIXELS]] } as const;
const kept = (page: Page) => readStored(() => page.evaluate(async (coreUrl) => {
  const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
  const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl), all: Record<string, string> = {};
  for (const e of (await loadLibraryMeta()).exhibits.filter((e: any) => e.seedVersion === undefined))
    for (const n of (await AnnotationSession.load(await openExhibitAnnotationsDir(e.slug), "x")).notes() as any[])
      all[`${e.slug}/${e.objects.find((o: any) => n.target.source.endsWith(`/${e.slug}/canvas/${o.id}`))?.label}/${n.body[0].value}`] = n.target.selector.value;
  return all;
}, CORE_URL));
const keptIn = (one: string, two: string, extra = {}) => ({ [`${one}/one/one in percent`]: PERCENT, [`${two}/two/two in percent`]: PERCENT, [`${two}/two/two in pixels`]: PIXELS, ...extra });

/** Studio: each note of the item opens at its place, and from the list. */
async function inStudio(page: Page, slug: string, item: keyof typeof NOTES): Promise<void> {
  await page.goto(`/studio/#/${slug}`);
  await page.locator("[data-plate-id]").filter({ hasText: item }).click();
  const layer = page.locator(".a9s-osd-drawinglayer > g"), words = page.getByRole("textbox", { name: /^(Note|Comment)/ }).first();
  await expect(layer).toBeAttached();
  for (const [name, place] of NOTES[item]) {
    await page.waitForTimeout(500);
    await page.mouse.click(...await layer.evaluate((g, [x, y]) => { const p = new DOMPoint(x, y).matrixTransform((g as SVGGElement).getScreenCTM()!); return [p.x, p.y] as [number, number]; }, place === PERCENT ? [80, 210] : [250, 180]));
    await expect(words).toHaveValue(name);
    await page.keyboard.press("Escape");
  }
  for (const [name] of NOTES[item]) { // after the presses: the list moves the camera to the note
    await page.getByRole("list", { name: "Notes on this item" }).getByText(name).click();
    await expect(words).toHaveValue(name);
    await page.keyboard.press("Escape");
  }
}

/** The reader: each note has a mark where it belongs in the picture (400 by 300), and opens from the mark and from the list. */
async function inReader(page: Page, item: keyof typeof NOTES): Promise<void> {
  const marks = page.locator("[id^=archie-region-]"), open = page.locator(".open-note"), list = page.getByRole("list", { name: "Notes on this item" });
  await expect(marks).toHaveCount(NOTES[item].length, { timeout: 20_000 });
  await page.waitForTimeout(500);
  if (item === "two") {
    const boxes = await marks.evaluateAll((all) => all.map((m) => { const b = m.getBoundingClientRect(); return [b.x, b.y, b.width, b.height]; }).sort((a, b) => a[0]! - b[0]!));
    const [left, right] = boxes as [number[], number[]], scale = right[2]! / 100;
    expect((right[0]! - left[0]!) / scale).toBeCloseTo(160, -1);
    expect((left[1]! - right[1]!) / scale).toBeCloseTo(30, -1);
    expect(left[2]! / scale).toBeCloseTo(80, -1);
  }
  for (const [name] of NOTES[item]) {
    await list.getByText(name).click();
    await expect(open).toContainText(name);
    await page.keyboard.press("Escape");
  }
}

test("notes in percent stay with the others through a move, an address, each copy and a join", async ({ page, browser, baseURL }) => {
  test.setTimeout(120_000);
  const start = async (page: Page) => {
    await page.addInitScript(() => {
      localStorage.setItem("archie.displayName.v1", "Tester");
      delete (window as any).showSaveFilePicker;
      delete (window as any).showDirectoryPicker; // a file is a download then
      if (sessionStorage.getItem("folder")) (window as any).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle("Documents", { create: true });
    });
    await page.goto("/studio/");
  };
  await start(page);
  const picture = await plate(page);
  await page.getByRole("button", { name: /New exhibit/ }).first().click();
  await chooseFiles(page, ["one", "two"].map((name) => ({ name: `${name}.png`, mimeType: "image/png", buffer: picture })));
  await page.getByRole("dialog").getByLabel(/title|name/i).first().fill("Plates");
  await page.getByRole("button", { name: /Create exhibit/ }).click();
  await expect(page.locator("[data-plate-id]")).toHaveCount(2);
  await expectStored(page, '"two"');
  await page.evaluate(async ([coreUrl, notes]) => {
    const { loadLibraryMeta, openExhibitAnnotationsDir } = await import("/studio/src/store.ts" as string);
    const { AnnotationSession } = await import(/* @vite-ignore */ coreUrl as string);
    const exhibit = (await loadLibraryMeta()).exhibits.find((e: any) => e.slug === "plates");
    const dir = await openExhibitAnnotationsDir("plates"), session = await AnnotationSession.load(dir, () => "x");
    for (const o of exhibit.objects) for (const [text, value] of (notes as any)[o.label])
      session.createNote({ target: { type: "SpecificResource", source: `https://archie.local/plates/canvas/${o.id}`, selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value } }, body: [{ type: "TextualBody", value: text, purpose: "commenting" }] });
    await session.save(dir);
  }, [CORE_URL, NOTES] as const);
  await page.reload();
  await expect.poll(() => kept(page)).toEqual(keptIn("plates", "plates"));
  await inStudio(page, "plates", "one");
  await inStudio(page, "plates", "two");

  await test.step("move and Undo", async () => {
    await page.goto("/studio/#/plates");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await page.locator("[data-plate-id]").filter({ hasText: "two" }).click();
    await page.getByRole("button", { name: "More for the selected items" }).click();
    await page.getByRole("menuitem", { name: "Move to another exhibit…" }).click();
    await page.getByRole("dialog").getByRole("textbox").fill("Loose pages");
    await page.getByRole("dialog").getByRole("button", { name: "Move 1 item" }).click();
    await expect.poll(() => kept(page)).toEqual(keptIn("plates", "loose-pages"));
    await page.getByRole("button", { name: "Undo", exact: true }).first().click();
    await expect.poll(() => kept(page)).toEqual(keptIn("plates", "plates"));
    await inStudio(page, "plates", "two");
  });

  await test.step("a new address", async () => {
    await page.goto("/studio/#/plates/about");
    await page.getByRole("textbox", { name: "Address" }).fill("sheets");
    await page.getByRole("button", { name: "Change address" }).click();
    await expect.poll(() => kept(page)).toEqual(keptIn("sheets", "sheets"));
    await inStudio(page, "sheets", "one");
    await inStudio(page, "sheets", "two");
  });

  const dialog = page.getByRole("dialog", { name: "Publish" });
  await test.step("a website, and the embed on another page", async () => {
    await page.goto("/studio/#/sheets");
    await page.evaluate(() => sessionStorage.setItem("folder", "yes"));
    await page.reload();
    await openExport(page);
    await skipName(dialog, dialog.locator('[data-export="folder-viewer"]'));
    await dialog.locator('[data-export="folder-viewer"]').click();
    await expect(dialog.getByRole("heading", { name: /Your site is in/ })).toBeVisible({ timeout: 40_000 });
    const files = new Map((await page.evaluate(async () => {
      const all: [string, number[]][] = [];
      const walk = async (dir: any, at: string): Promise<void> => { for await (const [name, h] of dir.entries()) if (h.kind === "directory") await walk(h, `${at}${name}/`); else all.push([`${at}${name}`, [...new Uint8Array(await (await h.getFile()).arrayBuffer())]]); };
      await walk(await (await navigator.storage.getDirectory()).getDirectoryHandle("Documents"), "");
      return all;
    })).map(([name, bytes]) => [name, Buffer.from(bytes)]));
    await dialog.getByRole("button", { name: "Done" }).click();
    // What another viewer reads: a place that Media Fragments allows, on the canvas of the item.
    const pages = [...files].filter(([name]) => /annotations\.json$/.test(name)).flatMap(([, text]) => JSON.parse(text.toString()).items ?? []);
    expect(pages.map((n: any) => n.target.selector.value).sort()).toEqual([PIXELS.replace("pixel:", ""), PERCENT, PERCENT]);
    for (const n of pages) expect(n.target.selector.type).toBe("FragmentSelector");

    const site = await page.context().newPage();
    const types: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json", png: "image/png", svg: "image/svg+xml" };
    await site.route("https://site.example/**", (route) => {
      const path = decodeURIComponent(new URL(route.request().url()).pathname).slice(1);
      if (path === "article.html") return route.fulfill({ contentType: "text/html", body: '<!doctype html><script type="module" src="_viewer/archie-viewer.js"></script><archie-viewer src="./" exhibit="sheets" style="display:block;height:700px"></archie-viewer>' });
      const body = files.get(path);
      return body ? route.fulfill({ body, contentType: types[path.split(".").pop()!] ?? "application/octet-stream" }) : route.fulfill({ status: 404, body: "" });
    });
    for (const at of ["viewer.html#/sheets", "article.html"]) for (const item of ["one", "two"] as const) {
      await site.goto("about:blank");
      await site.goto(`https://site.example/${at}`);
      if (at === "article.html") await site.getByRole("link", { name: "Plates" }).click();
      await site.getByRole("button", { name: new RegExp(`^${item}`) }).click();
      await inReader(site, item);
    }
    await site.close();
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
  });

  await test.step("the one-file export", async () => {
    await openExport(page);
    const [down] = await Promise.all([page.waitForEvent("download"), dialog.locator('[data-export="single-file"]').click()]);
    const path = test.info().outputPath("site.html"), file = await page.context().newPage();
    await down.saveAs(path);
    await dialog.getByRole("button", { name: "Done" }).click();
    for (const item of ["one", "two"] as const) {
      await file.goto("about:blank");
      await file.goto(`file://${path}`);
      await file.getByRole("link", { name: "Plates" }).click();
      await file.getByRole("button", { name: new RegExp(`^${item}`) }).click();
      await inReader(file, item);
    }
    await file.close();
  });

  const saved = async (from: Page) => {
    await expect(from.getByRole("dialog")).toHaveCount(0);
    const file = from.waitForEvent("download"), ask = from.getByRole("dialog").getByRole("button", { name: "Save", exact: true });
    await from.keyboard.press("Control+s");
    void ask.click({ timeout: 5000 }).catch(() => {}); // the question for a name comes only once
    const down = await file;
    return { name: "copy.archie.zip", mimeType: "application/zip", buffer: readFileSync(await down.path()) };
  };
  const pick = async (to: Page, file: Awaited<ReturnType<typeof saved>>, act: string) => {
    await to.goto("/studio/#/");
    const [chooser] = await Promise.all([to.waitForEvent("filechooser"), libraryMenu(to, act)]);
    await chooser.setFiles(file);
  };
  await test.step("the working copy opened again, and joined", async () => {
    const other = await (await browser.newContext({ baseURL: baseURL! })).newPage();
    await start(other);
    await expectStored(other, '"exhibits"');
    await pick(other, await saved(page), "Open a library file…");
    if (await replaceQuestion(other).isVisible({ timeout: 3000 }).catch(() => false)) await answerReplace(other);
    await expect.poll(() => kept(other)).toEqual(keptIn("sheets", "sheets"));
    await inStudio(other, "sheets", "one");
    await inStudio(other, "sheets", "two");
    // The colleague adds a note in the copy. Theirs comes in, and the notes that both have stay one.
    await other.getByRole("button", { name: /Whole image/ }).click();
    await other.locator(".note-editor-region").getByRole("textbox").first().fill("from the copy");
    await other.locator(".note-editor-region").getByRole("button", { name: "Done" }).click();
    await expectStored(other, "from the copy");
    await pick(page, await saved(other), "Add a colleague’s copy…");
    await page.getByRole("dialog", { name: /^Add “.*” to your library$/ }).getByRole("button", { name: "Add to my library" }).click();
    await expectStored(page, "from the copy");
    await inStudio(page, "sheets", "one");
    await inStudio(page, "sheets", "two");
    await expect(page.getByRole("list", { name: "Notes on this item" }).getByRole("listitem")).toHaveCount(3);
    await other.context().close();
  });
});
