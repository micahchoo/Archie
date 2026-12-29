// A film on the screen: all of it with its controls, and the box of a note that does not hide what it is about.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { expect, test, type Page } from "@playwright/test";
import { appendNew, asClientId, asExhibitId, asLibraryId, asObjectId, fragmentSelector, type AnnotationLog } from "@render/core";
import { LIBRARY_AT, serveLibrary } from "./library-site.js";

const film = (id: string, width: number, height: number) => ({ id: asObjectId(id), label: `Film ${id}`, mediaType: "video" as const, format: "video/webm", source: `/assets/${id}.webm`, duration: 2, width, height });
const bytes = (path: string) => readFile(fileURLToPath(new URL(path, import.meta.url)));

/** Two films. Each has a note on a part of the frame, from the start to the end, and one that lies half over it. */
async function open(page: Page, item: "tall" | "wide", width: number, height: number) {
  let log: AnnotationLog = [];
  for (const [on, value, at] of [["tall", "The upper half", "t=0,2&xywh=percent:20,10,50,40"], ["tall", "A corner", "t=0.5,2&xywh=percent:50,30,40,40"], ["wide", "The left", "t=0,1&xywh=percent:20,10,50,40"]] as const)
    log = appendNew(log, { target: { type: "SpecificResource", source: `${LIBRARY_AT}films/canvas/${on}`, selector: fragmentSelector(at) }, body: { type: "TextualBody", purpose: "commenting", value }, lastEditor: asClientId("a"), now: log.length + 1 }).log;
  await serveLibrary(page, { id: asLibraryId("l"), title: "Films", exhibits: [{ id: asExhibitId("films"), slug: "films", title: "Films", objects: [film("tall", 180, 320), film("wide", 320, 240)] }] }, log,
    { "tall.webm": await bytes("tall-2s.webm"), "wide.webm": await bytes("../../studio/e2e/media/pattern-1s.webm") });
  await page.setViewportSize({ width, height });
  await page.goto(`./#/films/o/${item}`);
  await expect.poll(() => page.locator(".media-stage video").evaluate((v: HTMLVideoElement) => v.videoWidth)).toBeGreaterThan(0);
}

for (const [device, width, height] of [["a phone", 390, 844], ["a small phone", 360, 640], ["a phone on its side", 844, 390], ["a desk", 1440, 900]] as const)
  for (const item of ["tall", "wide"] as const)
    test(`the whole ${item} film and its controls are on the screen of ${device}`, async ({ page }) => {
      await open(page, item, width, height);
      const places = () => page.locator(".media-stage").evaluate((stage) => {
        const of = (s: string) => stage.querySelector(s)!.getBoundingClientRect(), video = of("video"), area = of(".media-region"), map = of(".timeline"), all = stage.getBoundingClientRect(), own = stage.querySelector("video")!;
        return {
          shown: video.top >= area.top && video.bottom <= area.bottom && video.bottom <= map.top && map.bottom <= all.bottom + 1 && all.bottom <= innerHeight,
          shape: Math.abs(video.width / video.height - own.videoWidth / own.videoHeight) < 0.03,
          size: video.height > 60,
          scrolls: stage.querySelector(".media-region")!.scrollHeight > area.height + 1,
        };
      });
      await expect.poll(places).toEqual({ shown: true, shape: true, size: true, scrolls: false });
    });

test("the box of a note is lines, light and dark, with the film whole inside them", async ({ page }) => {
  await open(page, "tall", 1440, 900);
  await page.locator(".notes-list button", { hasText: "The upper half" }).click();
  await page.locator(".media-stage video").evaluate((v: HTMLVideoElement) => { v.pause(); v.currentTime = 1; });
  await expect(page.locator(".rbox")).toHaveCount(2);
  await expect(page.locator(".rbox.active")).toHaveCount(1);
  const looks = await page.locator(".rbox").evaluateAll((all) => all.map((box) => { const s = getComputedStyle(box); return { ground: s.backgroundColor, picture: s.backgroundImage, line: parseFloat(s.borderTopWidth), edges: s.boxShadow }; }));
  for (const { ground, picture, line, edges } of looks) {
    expect([ground, picture]).toEqual(["rgba(0, 0, 0, 0)", "none"]);
    expect(line).toBeGreaterThan(0);
    expect(edges).toMatch(/rgba?\(255, 255, 255/);
  }
});
