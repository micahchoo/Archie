import { render } from "svelte/server";
import { expect, it } from "vitest";
import ExportMenu from "./ExportMenu.svelte";
import { singleFileTooLargeText } from "./export-surface.js";
import { changedText, inTheWayText, leftExhibitsText, takenFoldersText, unprovenText } from "./folder-texts.js";
import type { ArchiveProbe } from "./archive-probe.js";

const MB = 1024 * 1024;
const probe = { tiers: { archival: { zipBytes: 300 * MB, publishedBytes: 310 * MB }, web: { zipBytes: 20 * MB, publishedBytes: 21 * MB } } } as ArchiveProbe;
const nothing = () => {};

it.each(["archival", "web"] as const)("the working copy is at full quality, and says its size and what it holds, with %s chosen", (tier) => {
  const { body } = render(ExportMenu, { props: { probe, tier, onselecttier: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing, onclose: nothing } });
  expect(/class="x-facts[^>]*>([^<]*)/.exec(body)?.[1]).toBe("about 300 MB");
  expect(body).toContain("it holds earlier versions and deleted notes too");
  // The choice is for the copies to read, so it comes before this row.
  expect(body.indexOf('class="quality')).toBeLessThan(body.indexOf('data-export="zip"'));
});

it("the deposit copy says what it holds, because an archive may make it public", () => {
  const { body } = render(ExportMenu, { props: { probe, tier: "archival", ondeposit: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing, onclose: nothing } });
  expect(body.slice(body.indexOf('data-export="deposit"'))).toContain("It holds earlier versions and deleted notes too, and an archive may make them public. Your original photos, with their place and camera data, are not in it.");
});

it("names the exhibits that are gone and still in the folder of the site: at most three, and how many more", () => {
  const left = ["Old mill", "Bridge", "Ferry", "Inn", "Well"].map((title) => ({ title, slug: title.toLowerCase().replace(" ", "-") }));
  expect(leftExhibitsText(left.slice(0, 1), "put the site online")).toBe("This folder still has “Old mill”, which is not in your library any more. Delete the folder old-mill before you put the site online.");
  expect(leftExhibitsText(left.slice(0, 2), "run the commands")).toBe("This folder still has “Old mill” (folder old-mill) and “Bridge” (folder bridge). They are not in your library any more. Delete their folders before you run the commands.");
  expect(leftExhibitsText(left, "put the site online")).toContain("“Old mill” (folder old-mill), “Bridge” (folder bridge), “Ferry” (folder ferry) and 2 more. They");
});

it("names what is not in the folder, and what stays there because nobody knows whose it is", () => {
  const again = "make the site again", [a, b] = [{ slug: "letters", title: "Letters" }, { slug: "maps", title: "Maps" }];
  expect(takenFoldersText([a], again)).toBe("“Letters” is not there, because the folder letters already has files that Archie did not make. Rename that folder, then make the site again.");
  expect(takenFoldersText([a, b], again)).toBe("“Letters” and “Maps” are not there, because the folders letters and maps already have files that Archie did not make. Rename those folders, then make the site again.");
  expect(inTheWayText(["a/index.html"], again)).toBe("Archie did not write a/index.html, because a file with that name is already there. Rename it, then make the site again.");
  expect(changedText(["a/assets/me.jpg"])).toBe("You had changed a/assets/me.jpg. Archie wrote it again, because an old file can show what you deleted. To keep your version of a picture, add it to your library.");
  expect(unprovenText(["a/assets/me.pdf"], "put the site online")).toBe("This file stays in the folder, because Archie can't tell if it made it: a/assets/me.pdf. Delete what nobody should see before you put the site online.");
  expect(unprovenText(["1", "2", "3", "4", "5"], "run the commands")).toBe("These files stay in the folder, because Archie can't tell if it made them: 1, 2, 3 and 2 more. Delete what nobody should see before you run the commands.");
});

it("a library that is too large for one file: the size at the chosen quality, and what to do", () => {
  const max = { mb: 50, openedMb: 100 };
  expect(singleFileTooLargeText({ mb: 99, tier: "archival" }, max)).toMatch(/^At Full quality this library is about 99 MB\. One file can hold about 50 MB, because.*Choose Web quality and try again, or make the folder/);
  expect(singleFileTooLargeText({ mb: 70, tier: "web" }, max)).toMatch(/^At Web quality this library is about 70 MB\..*\. Make the folder/);
  expect(singleFileTooLargeText({ mb: 300, tier: "archival", opened: true }, max)).toMatch(/^At Full quality this library takes about 300 MB once it is open\. One file can hold about 50 MB, and 100 MB once it is open, because/);
});
