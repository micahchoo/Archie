import { render } from "svelte/server";
import { expect, it } from "vitest";
import ExportMenu from "./ExportMenu.svelte";
import type { ArchiveProbe } from "./archive-probe.js";

const MB = 1024 * 1024;
const probe = { tiers: { archival: { zipBytes: 300 * MB }, web: { zipBytes: 20 * MB } } } as ArchiveProbe;
const nothing = () => {};

it.each([["archival", "300 MB"], ["web", "20 MB"]] as const)("at %s quality the working copy weighs %s", (tier, size) => {
  const { body } = render(ExportMenu, { props: { probe, tier, onzip: nothing, onfolderviewer: nothing, onback: nothing } });
  expect(/class="x-facts[^>]*>([^<]*)/.exec(body)?.[1]).toBe(`about ${size}`);
});
