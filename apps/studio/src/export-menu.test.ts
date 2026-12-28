import { render } from "svelte/server";
import { expect, it } from "vitest";
import ExportMenu from "./ExportMenu.svelte";
import { leftExhibitsText } from "./export-surface.js";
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

it("the deposit copy says what it holds, because an archive may make it public", () => {
  const { body } = render(ExportMenu, { props: { probe, tier: "archival", ondeposit: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing } });
  expect(body.slice(body.indexOf('data-export="deposit"'))).toContain("It holds earlier versions and deleted notes too, and an archive may make them public.");
});

it("names the exhibits that are gone and still in the folder of the site: at most three, and how many more", () => {
  const left = ["Old mill", "Bridge", "Ferry", "Inn", "Well"].map((title) => ({ title, slug: title.toLowerCase().replace(" ", "-") }));
  expect(leftExhibitsText(left.slice(0, 1), "put the site online")).toBe("This folder still has “Old mill”, which is not in your library any more. Delete the folder old-mill before you put the site online.");
  expect(leftExhibitsText(left.slice(0, 2), "run the commands")).toBe("This folder still has “Old mill” (folder old-mill) and “Bridge” (folder bridge). They are not in your library any more. Delete their folders before you run the commands.");
  expect(leftExhibitsText(left, "put the site online")).toContain("“Old mill” (folder old-mill), “Bridge” (folder bridge), “Ferry” (folder ferry) and 2 more. They");
});
