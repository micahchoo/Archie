// A browser sends each picture to GitHub by itself, and GitHub stops one who sends many. The screen says so before the
// press, and only then: not for a small site, not for what is online already, and not in the desktop app.
import { expect, it } from "vitest";
import { render } from "svelte/server";
import BeforePublish from "./BeforePublish.svelte";
import { probeArchive, uploadsOf, type QualityTier } from "./archive-probe.js";
import type { Going } from "./publish-flows.svelte.js";

const pictures = (n: number, width = 3000) => probeArchive(Array.from({ length: n }, (_, i) => ({
  name: `${i}.jpg`, relativePath: `box/${i}.jpg`, type: "image/jpeg", bytes: 300_000, width, height: width * 0.75,
})));
const online = (media?: number): Going => ({ entries: [], canBeMore: false, ...(media === undefined ? {} : { media }) });
const said = (over: { n: number; width?: number; tier?: QualityTier; going?: Going | null; oneByOne?: boolean }) =>
  render(BeforePublish, { props: { url: "https://me.github.io/site/", probe: pictures(over.n, over.width), tier: over.tier ?? "archival", names: ["Letters"], going: over.going ?? null, oneByOne: over.oneByOne ?? true, onselecttier: () => {} } })
    .body.match(/<p data-github-limit[^>]*>(.*?)<\/p>/s)?.[1]!.replace(/<!--.*?-->/g, "") ?? null;
const REST = "GitHub takes only a limited number in a short time, so it may stop the publish part-way. Then nothing is published, and what is online stays as it is. Archie for desktop sends all files at once.";

it("while nobody knows what is online, it speaks of a first publish", () => {
  expect(said({ n: 300 })).toBe(`A first publish to a place sends about 600 files. ${REST}`);
  expect(said({ n: 300, going: online() })).toMatch(/^A first publish to a place sends about 600 files/); // GitHub cut its list
});

it("counts only what is not online yet", () => {
  expect(said({ n: 300, going: online(0) })).toBe(`This publish sends about 600 files. ${REST}`);
  expect(said({ n: 300, going: online(200) })).toMatch(/^This publish sends about 400 files/);
  expect(said({ n: 300, going: online(598) })).toBeNull();
  expect(said({ n: 300, going: online(5000) })).toBeNull();
});

it("says nothing for a small site, and nothing in the desktop app", () => {
  expect(said({ n: 90 })).toBeNull();
  expect(said({ n: 91 })).not.toBeNull();
  expect(said({ n: 300, oneByOne: false })).toBeNull();
});

it("counts the tiles of a large scan at the quality that is chosen", () => {
  expect(said({ n: 1, width: 8000 })).toMatch(/^A first publish to a place sends about/);
  expect(said({ n: 1, width: 8000, tier: "web" })).toBeNull();
  const { archival } = pictures(1, 8000).tiers;
  expect(uploadsOf(archival)).toBe(2 + archival.tileFiles);
});
