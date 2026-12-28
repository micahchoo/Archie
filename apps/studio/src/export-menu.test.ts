import { render } from "svelte/server";
import { expect, it } from "vitest";
import ExportMenu from "./ExportMenu.svelte";
import type { ArchiveProbe } from "./archive-probe.js";

const MB = 1024 * 1024;
const probe = { tiers: { archival: { zipBytes: 300 * MB, publishedBytes: 310 * MB }, web: { zipBytes: 20 * MB, publishedBytes: 21 * MB } } } as ArchiveProbe;
const nothing = () => {};

it.each(["archival", "web"] as const)("the working copy is at full quality, and says its size and what it holds, with %s chosen", (tier) => {
  const { body } = render(ExportMenu, { props: { probe, tier, onselecttier: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing } });
  expect(/class="x-facts[^>]*>([^<]*)/.exec(body)?.[1]).toBe("about 300 MB");
  expect(body).toContain("it holds earlier versions and deleted notes too");
  // The choice is for the copies to read, so it comes before this row.
  expect(body.indexOf('class="quality')).toBeLessThan(body.indexOf('data-export="zip"'));
});
