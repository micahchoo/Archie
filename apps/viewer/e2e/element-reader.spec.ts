// What a visitor can count on in the next <archie-viewer>: the cases of recipes/reader-contracts.mjs, on the same
// library, and those of recipes/smoke.mjs that no test of the app itself has. Only what names the first element's
// markup is written anew.
import { expect, test, type Page } from "@playwright/test";
import { card, framed, go, goToNote, hold, marks, openContracts, openPage, PICTURE, PUBLISHED, openRow, reading, row } from "./element.js";
import { HALO } from "./offline.js";

const SLOW = "https://tracker.test/plate.svg";
const step = (page: Page, delta: "previous" | "next") => page.locator(".stage .canvas-nav, .canvas-dock .canvas-nav, .topbar .canvas-nav").first().getByRole("button").nth(delta === "next" ? 1 : 0);

test.describe("offline", () => {
  test("covers, thumbnails, notes, sheets and stories ask for nothing", async ({ page }) => {
    const log = await openContracts(page, { offline: true });
    await expect(page.locator("a.card")).toHaveCount(3);
    await go(page, "#/contracts");
    await expect(page.locator(".narrative")).toContainText("Narrative");
    await page.getByRole("button", { name: /all items/i }).first().click();
    await expect(page.locator("button.object")).toHaveCount(3);
    await goToNote(page, "mediaId");
    await expect(card(page, "Remote media")).toBeVisible();
    await page.locator(".note-pop .expand").click();
    await expect(page.locator(".sheet")).toBeVisible();
    await go(page, "#/contracts/o/image");
    await expect(page.getByText("can't be shown while the viewer is offline")).toBeVisible();
    await go(page, "#/slow/o/tape");
    await expect(page.getByText("can't be shown while the viewer is offline")).toBeVisible();
    expect(await page.locator('archie-viewer :is([src], [poster], [srcset], [style])').evaluateAll((all) => all.filter((n) => n.outerHTML.split(">")[0]!.includes("tracker.test")).length)).toBe(0);
    expect(log.remote).toEqual([]);
  });

  test("a library behind a link is refused, and opens when the page is online again", async ({ page }) => {
    const asked: string[] = [];
    page.on("request", (r) => { if (r.url().includes("exhibits.json")) asked.push(r.url()); });
    await openPage(page, '<archie-viewer offline src="https://tracker.test/library/"></archie-viewer>');
    await expect(page.getByRole("alert")).toHaveText("This viewer is offline and can't fetch a library from a URL.");
    expect(asked).toEqual([]);
    await page.locator("archie-viewer").evaluate((el) => { el.setAttribute("src", "/viewer/published/"); el.removeAttribute("offline"); });
    await expect(page.locator("a.card")).toHaveCount(6);
  });

  test("going offline stops a recording and its download, and what comes after", async ({ page }) => {
    const log = await openContracts(page);
    const asked = page.waitForRequest("https://tracker.test/note.png");
    await goToNote(page, "mediaId");
    await expect(card(page, "Remote media")).toBeVisible();
    await asked;
    await go(page, "#/slow/o/tape");
    await expect(page.locator("audio").first()).toBeAttached();
    await page.evaluate(() => {
      const shown = window.el.shadowRoot!.querySelector("audio")!;
      Object.assign(window, { shown });
      window.el.offline = true;
    });
    await expect(page.getByText("can't be shown while the viewer is offline")).toBeVisible();
    expect(await page.evaluate(() => { const { shown } = window as unknown as { shown: HTMLAudioElement }; return [shown.getAttribute("src"), shown.paused]; })).toEqual([null, true]);
    await page.waitForTimeout(200);
    const before = log.remote.length;
    await go(page, "#/");
    await goToNote(page, "mediaId");
    await expect(card(page, "Remote media")).toBeVisible();
    await page.locator(".note-pop .expand").click();
    await expect(page.locator(".sheet")).toBeVisible();
    await page.waitForTimeout(200);
    expect(log.remote.slice(before)).toEqual([]);
  });

  test("a picture on its way when the page goes offline never appears", async ({ page }) => {
    const log = await openContracts(page);
    const image = await hold(page, "https://tracker.test/image.jpg");
    await go(page, "#/contracts/o/image");
    await image.asked;
    await page.evaluate(() => { window.el.offline = true; });
    await expect(page.getByText("can't be shown while the viewer is offline")).toBeVisible();
    image.answer();
    await go(page, "#/contracts/o/audio");
    await expect(page.locator(".player audio")).toBeAttached();
    await expect(page.locator(".openseadragon-container")).toHaveCount(0);
    expect(log.errors).toEqual([]);
  });
});

test("a part of the code that comes too late does not take the visitor back", async ({ page }) => {
  await openContracts(page);
  const code = await hold(page, /\/element\/ExhibitView[^/]*\.js$|\/element\/(?!archie-viewer|fixture)[^/]+\.js$/);
  await go(page, "#/contracts/o/image");
  await code.asked;
  await go(page, "#/");
  code.answer();
  await page.waitForTimeout(500);
  await expect(page.getByRole("heading", { level: 1, name: "Reader contracts" })).toBeVisible();
  await expect(page.locator(".reader, .note-pop")).toHaveCount(0);
});

test("a part of the code that does not come leaves a message, and the page as it was", async ({ page }) => {
  const log = await openContracts(page);
  await page.route(/\/element\/(?!archie-viewer|fixture)[^/]+\.js$/, (route) => route.abort());
  await go(page, "#/contracts/o/audio");
  await expect(page.getByRole("alert")).toContainText("Reload to try again");
  expect(log.errors).toEqual([]);
});

test.describe("a slow server", () => {
  test("the notes are there before the picture, and the last one chosen is framed when it arrives", async ({ page }) => {
    await openContracts(page);
    const plate = await hold(page, SLOW);
    await go(page, "#/slow/o/plate");
    await row(page, "Near corner note").click();
    await expect(card(page, "Near corner note")).toBeVisible();
    await plate.asked;
    await expect(page.locator(".stage [role=status], main [role=status]").first()).toBeVisible();
    await row(page, "Far corner note").click();
    await expect(card(page, "Far corner note")).toBeVisible();
    await expect(openRow(page, "Note 2 of 2")).toBeVisible();
    const focus = () => page.evaluate(() => window.el.shadowRoot!.activeElement?.textContent);
    const before = await focus();
    plate.answer();
    await framed(page, "Far corner note");
    expect(await focus()).toBe(before);
    await row(page, "Near corner note").click();
    await framed(page, "Near corner note");
  });

  test("an address to a note opens its words before the picture", async ({ page }) => {
    await openContracts(page);
    const plate = await hold(page, SLOW);
    await goToNote(page, "farId", "slow");
    await expect(card(page, "Far corner note")).toBeVisible();
    plate.answer();
    await framed(page, "Far corner note");
  });

  test("a Reading chosen before the picture is the one drawn on it, and the marks keep their notes' words", async ({ page }) => {
    await openContracts(page);
    const plate = await hold(page, SLOW);
    await go(page, "#/slow/o/plate");
    await reading(page, "Layer").click();
    await expect(row(page, "Note of the layer")).toBeVisible();
    plate.answer();
    await expect(marks(page)).toHaveCount(3);
    const names = () => marks(page).evaluateAll((all) => all.map((m) => m.getAttribute("aria-label")).sort());
    expect(await names()).toEqual(["Far corner note", "Near corner note", "Note of the layer"]);
    await reading(page, "General").click();
    await expect(marks(page)).toHaveCount(2);
    expect(await names()).toEqual(["Far corner note", "Near corner note"]);
  });

  test("the story can be read before the picture, and a step keeps the picture that is on its way", async ({ page }) => {
    await openContracts(page);
    const plate = await hold(page, SLOW);
    await go(page, "#/slow/s/near");
    await expect(page.locator(".narrative")).toContainText("The near corner.");
    await page.locator(".openseadragon-container").first().evaluate((n) => { Object.assign(window, { pending: n }); });
    await step(page, "next").click();
    await expect(page.locator(".canvas-nav").first()).toContainText("2 of 3");
    plate.answer();
    await framed(page, "Far corner note");
    expect(await page.evaluate(() => (window as unknown as { pending: Element }).pending.isConnected)).toBe(true);
  });

  test("a recording that does not answer holds back neither its notes nor the one in the link", async ({ page }) => {
    await openContracts(page);
    await hold(page, "https://tracker.test/tape.wav");
    await goToNote(page, "lateId", "slow");
    await expect(card(page, "Late moment")).toBeVisible();
    await page.getByRole("complementary").getByRole("button", { name: /Early moment/ }).click();
    await expect(card(page, "Early moment")).toBeVisible();
  });

  test("a picture that fails says so and leaves the notes", async ({ page }) => {
    await openContracts(page);
    await page.route(SLOW, (route) => route.abort());
    await go(page, "#/slow/o/plate");
    await expect(page.locator(".stage").getByRole("alert")).toBeVisible();
    await row(page, "Near corner note").click();
    await expect(page.locator(".stage").getByRole("alert")).toBeVisible();
    await expect(card(page, "Near corner note")).toBeVisible();
    await row(page, "Far corner note").click();
    await expect(card(page, "Far corner note")).toBeVisible();
  });
});

test("a tiled picture: a wait until its first part, and a message when no part comes", async ({ page }) => {
  await openContracts(page);
  let answer = (_n: number) => 503, asked = 0;
  await page.route("https://tracker.test/tiled/**", (route) => {
    const headers = { "access-control-allow-origin": "*" };
    if (route.request().url().endsWith("/info.json")) {
      return route.fulfill({ headers, json: {
        "@context": "http://iiif.io/api/image/2/context.json", "@id": "https://tracker.test/tiled", protocol: "http://iiif.io/api/image",
        profile: ["http://iiif.io/api/image/2/level2.json"], tiles: [{ width: 256, scaleFactors: [1, 2, 4, 8, 16, 32] }], width: 8000, height: 6400,
      } });
    }
    const status = answer(++asked);
    return status === 200 ? route.fulfill({ headers, contentType: "image/svg+xml", body: PICTURE }) : route.fulfill({ status, headers, body: "" });
  });
  await go(page, "#/long/o/tiled");
  await expect(page.locator(".stage").getByRole("alert")).toBeVisible();
  expect(asked).toBeGreaterThan(1);
  answer = () => 200;
  await go(page, "#/long/o/page");
  await expect(marks(page)).toHaveCount(24);
  await go(page, "#/long/o/tiled");
  await expect(page.locator(".openseadragon-canvas").first()).toBeVisible();
  await expect(page.locator(".stage").getByRole("alert")).toHaveCount(0);
});

test("a link into a Reading turns it on, and a recording waits to be played", async ({ page }) => {
  await openContracts(page);
  await goToNote(page, "readingId");
  await expect(card(page, "Exclusive cipher zebra")).toBeVisible();
  await expect(reading(page, "Cipher")).toHaveAttribute("aria-checked", "true");
  expect(await page.locator(".player audio").evaluate((n: HTMLAudioElement) => [n.paused, n.currentTime])).toEqual([true, 0]);
});

test("the finder goes to a note in another Reading, on the picture that is open, and in another item", async ({ page }) => {
  await openContracts(page);
  const find = async (words: string, hit: string) => {
    await page.locator(".finder-trigger").click();
    await page.getByLabel("Search notes").fill(words);
    await page.locator(".finder").getByRole("button", { name: hit }).or(page.locator(".finder").getByRole("option", { name: hit })).first().click();
    await expect(card(page, hit)).toBeVisible();
  };
  await go(page, "#/slow/o/plate");
  await expect(marks(page)).toHaveCount(2);
  await page.locator(".openseadragon-container").first().evaluate((n) => { Object.assign(window, { kept: n }); });
  await find("far corner", "Far corner note");
  await framed(page, "Far corner note");
  await find("layer", "Note of the layer");
  await framed(page, "Note of the layer");
  await expect(reading(page, "Layer")).toHaveAttribute("aria-checked", "true");
  expect(await page.evaluate(() => (window as unknown as { kept: Element }).kept.isConnected)).toBe(true);
  await find("late", "Late moment");
  await expect(page.locator(".player")).toBeVisible();
  // A link does the same as the finder, also outside a story.
  await go(page, "#/contracts/o/audio");
  await expect(card(page)).toHaveCount(0);
});

test("the sheet of a note holds its words, takes the keyboard, and gives it back", async ({ page }) => {
  await openContracts(page);
  await goToNote(page, "nearId", "slow");
  const expand = card(page).getByRole("button", { name: "Expand note to a reading sheet" });
  await expand.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toContainText("Near corner note");
  const inside = () => page.evaluate(() => !!window.el.shadowRoot!.activeElement?.closest('[role="dialog"]'));
  await expect.poll(inside).toBe(true);
  for (let i = 0; i < 6; i++) { await page.keyboard.press("Tab"); expect(await inside()).toBe(true); }
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(card(page, "Near corner note")).toBeVisible();
  await expect(expand).toBeFocused();
});

test("the open note does not cover the small map of the picture", async ({ page }) => {
  await openContracts(page);
  await page.evaluate(() => { window.el.target = `#/long/a/${window.fixture.longIds[0]}`; });
  await expect(marks(page).first()).toBeAttached();
  await expect(card(page)).toBeVisible();
  const map = (await page.locator(".navigator").boundingBox())!;
  const note = (await card(page).boundingBox())!;
  expect(map.width).toBeGreaterThan(20);
  expect(map.y + map.height <= note.y + 1 || map.x >= note.x + note.width || map.x + map.width <= note.x).toBe(true);
});

test("a Reading stays on in the next item, and does not come along into another exhibit", async ({ page }) => {
  await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich/o/ex-voynich.o1" style="height:800px"></archie-viewer>`);
  await reading(page, "Cipher reading").click();
  await expect(reading(page, "Cipher reading")).toHaveAttribute("aria-checked", "true");
  await page.getByRole("button", { name: /^Enter reading/ }).click(); // a Reading introduces itself first
  await page.getByRole("button", { name: "Next item" }).click();
  await expect(page.getByText("Item 2 of 12")).toBeVisible();
  await expect(reading(page, "Cipher reading")).toHaveAttribute("aria-checked", "true");
  await page.locator("archie-viewer").evaluate((el) => el.setAttribute("target", "#/voynich-reading"));
  await expect(page.locator(".narrative")).toBeVisible();
  await expect(reading(page, "General notes")).toHaveAttribute("aria-checked", "true");
});

test("a note about the whole recording can be read, and does not move the recording", async ({ page }) => {
  await openContracts(page);
  await goToNote(page, "wholeId");
  await expect(page.getByText("About the whole recording", { exact: true })).toBeVisible();
  await expect(card(page, "Whole recording context")).toBeVisible();
  expect(await page.locator("audio").evaluate((a: HTMLAudioElement) => [a.currentTime, a.paused])).toEqual([0, true]);
});

test("a real click on a mark opens its note, and the ring around it lets the next click through", async ({ page }) => {
  await openContracts(page);
  await goToNote(page, "nearId", "slow");
  await framed(page, "Near corner note");
  await expect(page.locator(HALO).first()).toBeAttached();
  const at = (await marks(page).first().boundingBox())!;
  await page.locator(".note-pop .close").click();
  await expect(card(page)).toHaveCount(0);
  await page.mouse.click(at.x + at.width / 2, at.y + at.height / 2);
  await expect(card(page, "Near corner note")).toBeVisible();
});

for (const width of [1000, 500]) {
  test(`nothing in it moves the page around it (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 600 });
    await openContracts(page, { style: "" });
    await page.evaluate(() => { for (const where of ["beforebegin", "afterend"] as const) window.el.insertAdjacentHTML(where, '<div style="height:1600px"></div>'); });
    /** Put the page at `top`, act, and wait for the effect. Then the page must be where it was. */
    const still = async (what: string, act: () => Promise<unknown>, done: () => Promise<unknown>, top = 1400) => {
      await page.evaluate((top) => new Promise<void>((ready) => {
        scrollTo(0, top);
        requestAnimationFrame(() => requestAnimationFrame(() => { Object.assign(window, { moves: [] as number[] }); onscroll = () => { (window as unknown as { moves: number[] }).moves.push(scrollY); }; ready(); }));
      }), top);
      await act();
      await done();
      await page.waitForTimeout(150);
      expect(await page.evaluate(() => ({ at: scrollY, moves: (window as unknown as { moves: number[] }).moves })), what).toEqual({ at: top, moves: [] });
    };
    // By script: Playwright's own click scrolls the page to what it clicks.
    const press = (selector: string, text = "") => page.evaluate(([selector, text]) => {
      const all = [...window.el.shadowRoot!.querySelectorAll<HTMLElement>(selector!)].filter((n) => n.textContent!.includes(text!));
      all[0]!.focus({ preventScroll: true });
      all[0]!.click();
    }, [selector, text] as const);
    const current = (n: number) => expect(openRow(page, `Note ${n} of 24`)).toBeAttached();
    const inList = () => expect.poll(() => page.evaluate(() => {
      const row = window.el.shadowRoot!.querySelector('.notes-list [aria-current="true"]')!;
      let pane = row.parentElement!;
      while (!/auto|scroll/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement!;
      const [r, p] = [row.getBoundingClientRect(), pane.getBoundingClientRect()];
      return r.top >= p.top - 1 && r.bottom <= p.bottom + 1;
    }), { message: "the open note's row shows in the list" }).toBe(true);

    await still("a link to a note", () => page.evaluate(() => { window.el.target = `#/long/a/${window.fixture.longIds[23]}`; }), () => current(24), 0);
    await inList();
    await expect(marks(page)).toHaveCount(24);
    await still("a row in the list", () => press(".notes-list button", "Folio line 12"), () => current(12));
    await still("a mark on the picture", () => page.evaluate(() => {
      window.el.shadowRoot!.querySelector('[id^="archie-region-"][aria-label="Folio line 24"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    }), () => current(24));
    await inList();
    await still("the note as a sheet", () => press(".note-pop .expand"), () => expect(page.locator(".sheet")).toBeVisible());
    await still("the sheet closed", () => press(".sheet .sheet-close"), () => expect(page.locator(".sheet")).toHaveCount(0));
    await still("the next item", () => press('.topbar .canvas-nav button:last-of-type'), () => expect(page.locator(".topbar .canvas-nav")).toContainText("2 of 3"));
    await still("a story", () => go(page, "#/slow/s/near"), () => expect(page.locator(".narrative")).toBeVisible());
    await still("the next section", () => press(".canvas-dock .canvas-nav button:last-of-type"), () => expect(page.locator(".canvas-dock .canvas-nav")).toContainText("2 of 3"));
  });
}

test("a step or a change of Reading with the keyboard leaves the keyboard on that control", async ({ page }) => {
  await openContracts(page);
  /** Press Enter on the control that `from` finds, wait for `landed`, and give the control that has the keyboard. */
  const press = async (from: ReturnType<Page["locator"]>, landed: () => Promise<unknown>) => {
    await from.focus();
    await page.keyboard.press("Enter");
    await landed();
    return expect(from, "the keyboard stays");
  };
  await go(page, "#/slow/s/near");
  const count = (text: string) => () => expect(page.locator(".canvas-nav").first()).toContainText(text);
  await expect(page.locator(".narrative")).toBeVisible();
  await (await press(step(page, "next"), count("2 of 3"))).toBeFocused();
  await step(page, "next").focus();
  await page.keyboard.press("Enter"); // the last: this button is now of no use
  await count("3 of 3")();
  expect(await page.evaluate(() => !!window.el.shadowRoot!.activeElement)).toBe(true);
  await go(page, "#/slow/o/plate");
  for (const name of ["Layer", "General"]) {
    await (await press(reading(page, name), () => expect(reading(page, name)).toHaveAttribute("aria-checked", "true"))).toBeFocused();
  }
});

for (const width of [1200, 800, 360]) {
  test(`the steppers keep to one line, inside the reader (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openContracts(page, { head: "<style>body{margin:0}</style>" });
    for (const address of ["#/slow/s/near", "#/long/o/page"]) {
      await go(page, address);
      const nav = page.locator(address.includes("/s/") ? ".canvas-dock .canvas-nav" : ".topbar .canvas-nav");
      await expect(nav).toBeVisible();
      expect(await nav.evaluate((bar) => {
        const words = document.createRange();
        words.selectNodeContents(bar);
        const box = bar.getBoundingClientRect(), all = window.el.getBoundingClientRect();
        const lines = [...bar.children].map((part) => { words.selectNodeContents(part); const r = [...words.getClientRects()].filter((x) => x.width > 0); return Math.max(...r.map((x) => x.top)) - Math.min(...r.map((x) => x.top)) < 12; });
        return { lines: lines.every(Boolean), inside: box.left >= all.left - 1 && box.right <= all.right + 1 };
      }), address).toEqual({ lines: true, inside: true });
    }
  });
}

for (const width of [360, 390]) {
  test(`the bar at the foot has room for its words in any font (${width} px)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich-reading"></archie-viewer>`, { head: "<style>body{margin:0}</style>" });
    const bar = page.locator(".chrome-dock");
    await expect(bar.getByRole("button")).toHaveCount(3);
    // DejaVu Sans is about the widest that a system has.
    await page.locator("archie-viewer").evaluate((el) => {
      const wide = new CSSStyleSheet();
      wide.replaceSync('button { font-family: "DejaVu Sans", Verdana, sans-serif !important; }');
      el.shadowRoot!.adoptedStyleSheets.push(wide);
    });
    const boxes = await bar.getByRole("button").evaluateAll((all) => all.map((n) => { const { left, right, height } = n.getBoundingClientRect(); return { left, right, height, cut: n.scrollWidth > n.clientWidth }; }));
    for (const [i, box] of boxes.entries()) {
      expect(box.cut).toBe(false);
      expect(box.height, "one line").toBeLessThan(45);
      expect(box.left).toBeGreaterThanOrEqual(i ? boxes[i - 1]!.right : 0);
      expect(box.right).toBeLessThanOrEqual(width);
    }
  });
}

test("an item shows its own credit and licence, and an exhibit its own", async ({ page }) => {
  await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich"></archie-viewer>`);
  await expect(page.locator(".overview")).toContainText("Beinecke Rare Book and Manuscript Library");
  await page.locator("archie-viewer").evaluate((el) => el.setAttribute("target", "#/voynich/o/ex-voynich.o12"));
  await expect(page.locator(".player")).toContainText("Elias Schwerdtfeger");
  await page.locator(".player summary").first().click();
  await expect(page.locator('.player a[href*="creativecommons.org"]').first()).toBeVisible();
});

test("every note of a published item is in its list, in its own words", async ({ page }) => {
  await openPage(page, `<archie-viewer ${PUBLISHED} target="#/voynich/o/ex-voynich.o1"></archie-viewer>`);
  await expect(page.locator(".notes-list button").first()).toBeVisible();
  const words = await page.locator(".notes-list button").allInnerTexts();
  expect(words.every((text) => /\w{3,} \w+/.test(text))).toBe(true);
  await page.locator(".notes-list button").first().click();
  await expect(card(page)).toBeVisible();
  // A Reading is an exhibit's own: it does not follow into another one.
  await expect(page.locator('.legend [aria-checked="true"]')).toContainText("General");
});
