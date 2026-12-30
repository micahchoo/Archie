import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import ExportMenu from "./ExportMenu.svelte";
import { singleFileTooLargeText } from "./export-surface.js";
import { changedText, inTheWayText, takenFoldersText } from "./folder-texts.js";
import { leftExhibitsText, unprovenText } from "./site-folder-texts.js";
import PublishNotes from "./PublishNotes.svelte";
import ZipForVisitors from "./ZipForVisitors.svelte";
import type { ArchiveProbe } from "./archive-probe.js";
import type { ToKnow } from "./publish-flows.svelte.js";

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

it("asks for the quality only when Web quality is smaller", () => {
  const body = (web: number, tier: "archival" | "web" = "archival", tiles = 0) => render(ExportMenu, { props: { probe: { tiers: { archival: { zipBytes: 101 * MB, publishedBytes: 101 * MB, publishedFiles: 40 + tiles }, web: { zipBytes: web * MB, publishedBytes: web * MB, publishedFiles: 40 } } } as ArchiveProbe, tier, onselecttier: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing, onclose: nothing } }).body;
  expect(body(60)).toContain("Web quality");
  for (const web of [101, 186]) expect(body(web)).not.toMatch(/Web quality|Change</);
  expect(body(186, "archival", 700)).toContain("Web quality"); // far fewer files
  expect(body(186, "web")).toContain("Change<"); // who chose it before can leave it
});

it("the deposit copy says what it holds, because an archive may make it public", () => {
  const { body } = render(ExportMenu, { props: { probe, tier: "archival", ondeposit: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing, onclose: nothing } });
  expect(body.slice(body.indexOf('data-export="deposit"'))).toContain("It holds earlier versions and deleted notes too, and an archive may make them public. Your original photos, with their place and camera data, are not in it.");
});

it("a backup and a deposit copy say how many pictures are smaller than the author's own, and do not promise them", () => {
  const big = { source: "/assets/1-a.jpg", asAdded: { width: 10000, height: 7000, type: "image/jpeg" } }, whole = { source: "/assets/2-b.jpg", asAdded: { width: 400, height: 300, type: "image/jpeg", kept: true as const } };
  const rows = (...objects: (typeof big | typeof whole)[]) => {
    const { body } = render(ExportMenu, { props: { probe, tier: "archival", purpose: "keep", exhibits: [{ slug: "a", title: "A", objects }], onsave: nothing, ondeposit: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing, onclose: nothing } });
    const at = body.indexOf('data-export="deposit"');
    return [body.slice(body.indexOf('data-export="save"'), at), body.slice(at)] as const;
  };
  for (const row of rows(big, whole)) expect(row).toContain("1 of 2 pictures is in it only as a smaller or converted copy. Keep your originals.");
  const [backup, deposit] = rows(whole);
  expect(backup).toContain("Your picture is in it as you added it.");
  expect(deposit).not.toMatch(/as you added|smaller/);
});

it("names the exhibits that are gone and still in the folder of the site: at most three, and how many more", () => {
  const left = ["Old mill", "Bridge", "Ferry", "Inn", "Well"].map((title) => ({ title, slug: title.toLowerCase().replace(" ", "-") }));
  expect(leftExhibitsText(left.slice(0, 1), "put the site online")).toBe("This folder still has “Old mill”, which is not in your library any more. Delete the folder old-mill before you put the site online.");
  expect(leftExhibitsText(left.slice(0, 2), "run the commands")).toBe("This folder still has “Old mill” (folder old-mill) and “Bridge” (folder bridge). They are not in your library any more. Delete their folders before you run the commands.");
  expect(leftExhibitsText(left, "put the site online")).toContain("“Old mill” (folder old-mill), “Bridge” (folder bridge), “Ferry” (folder ferry) and 2 more. They");
});

it("does not say of an exhibit with a new address that it is gone: it says which old folder is still there", () => {
  const moved = ["Birds", "Boats"].map((title) => ({ slug: `old-${title.toLowerCase()}`, title, now: { slug: title.toLowerCase(), title } }));
  expect(leftExhibitsText(moved.slice(0, 1), "put the site online")).toBe("“Birds” has the address birds now, but its old folder old-birds is still here, so visitors can find it at the old address too. If you don't want that, delete the folder old-birds before you put the site online.");
  expect(leftExhibitsText([...moved, { slug: "inn", title: "Inn" }], "run the commands")).toBe("This folder still has “Inn”, which is not in your library any more. Delete the folder inn before you run the commands. These exhibits have a new address, but their old folders are still here, so visitors can find them at the old address too: “Birds” (old folder old-birds) and “Boats” (old folder old-boats). If you don't want that, delete the old folders before you run the commands.");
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

it("the choice of quality has the size of each file that comes out, not only that of a website", () => {
  const of = { archival: { zipBytes: 36 * MB, publishedBytes: 97 * MB, publishedFiles: 900 }, web: { zipBytes: 9 * MB, publishedBytes: 12 * MB, publishedFiles: 40 } };
  const { body } = render(ExportMenu, { props: { probe: { tiers: of } as ArchiveProbe, tier: "web", purpose: "give", onselecttier: nothing, onsinglefile: nothing, onvisitors: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing, onclose: nothing } });
  expect([...body.matchAll(/class="size[^>]*>([^<]*)/g)].map((m) => m[1])).toEqual(["about 48 MB as .html, 97 MB as a website, 36 MB as .archie.zip", "about 12 MB as .html, 12 MB as a website, 9 MB as .archie.zip"]);
});

describe("a copy that is too large for one file", () => {
  const max = { mb: 50, openedMb: 100 };
  it("says both sizes, and advises Web quality only when that fits", () => {
    expect(singleFileTooLargeText({ mb: 99, tier: "archival", web: { mb: 30, fits: true } }, max)).toMatch(/^At Full quality this library is about 99 MB, and at Web quality about 30 MB\. One file can hold about 50 MB, because a phone may not open a larger one\. Choose Web quality, or make the folder/);
    const both = singleFileTooLargeText({ mb: 279, tier: "archival", web: { mb: 187, fits: false } }, max);
    expect(both).toMatch(/^At Full quality this library is about 279 MB, and at Web quality about 187 MB\..*one\. Make the folder/);
    expect(both).not.toContain("Choose Web");
    // The size at Web quality is a guess, so just under the limit it promises nothing.
    expect(singleFileTooLargeText({ mb: 99, tier: "archival", web: { mb: 48, fits: false } }, max)).toContain("one. Choose Web quality, which may be small enough, or make the folder");
    expect(singleFileTooLargeText({ mb: 70, tier: "web" }, max)).toMatch(/^At Web quality this library is about 70 MB\..*one\. Make the folder/);
    expect(singleFileTooLargeText({ mb: 300, tier: "archival", opened: true, web: { mb: 280, fits: false } }, max)).toMatch(/^At Full quality this library takes about 300 MB once it is open, and at Web quality about 280 MB\. One file can hold about 50 MB, and 100 MB once it is open, because/);
  });
  it("does not name Web quality when it is not smaller", () => {
    for (const mb of [101, 186]) expect(singleFileTooLargeText({ mb: 101, tier: "archival", web: { mb, fits: false } }, max)).toMatch(/^At Full quality this library is about 101 MB\. One file can hold about 50 MB, [^.]*\. Make the folder/);
  });
  it("names the choice of one exhibit, with the quality at which one fits", () => {
    expect(singleFileTooLargeText({ mb: 187, tier: "web", oneFits: "web" }, max)).toContain("one. Choose one exhibit under “What goes into the copy”, or make the folder");
    expect(singleFileTooLargeText({ mb: 279, tier: "archival", web: { mb: 40, fits: true }, oneFits: "archival" }, max)).toContain("one. Choose Web quality, or one exhibit under “What goes into the copy”, or make the folder");
    expect(singleFileTooLargeText({ mb: 9000, tier: "archival", web: { mb: 900, fits: false }, oneFits: "web" }, max)).toContain("one. Choose one exhibit under “What goes into the copy” and Web quality, or make the folder");
  });
  it("calls one exhibit an exhibit", () => {
    expect(singleFileTooLargeText({ mb: 70, tier: "web", ofExhibit: true }, max)).toMatch(/^At Web quality this exhibit is about 70 MB\./);
  });
});

const words = (html: string) => html.replaceAll("</p>", " ").replace(/<!--.*?-->|<[^>]+>/g, "").replace(/\s+/g, " ");
const toKnow: ToKnow = {
  hidden: { items: [{ exhibitSlug: "a", objectId: "1", label: "Letter" }], links: [{ exhibitSlug: "a", in: "note", name: "Post", text: "the letter" }], sections: [], empty: [{ slug: "b", title: "Maps" }] },
  named: [{ slug: "maps", title: "maps", byTitle: true, byAddress: false }],
  same: [],
  twoVersions: { code: "two-versions", severity: "warn", count: 1, examples: ["Post"], undecided: { notes: 1, sections: 0, slug: "a" } },
};
const menu = (more: object) => render(ExportMenu, { props: { probe, tier: "web", ondeposit: nothing, onsinglefile: nothing, onzip: nothing, onfolderviewer: nothing, onback: nothing, onclose: nothing, ...more } }).body;
const row = (body: string, id: string) => words(body.slice(body.indexOf(`data-export="${id}"`)).split("</button>")[0]!);

it("the first way to give a library away is the file to read, and only the working copy asks for care with hidden items", () => {
  const body = menu({ toKnow, onvisitors: nothing });
  expect([...body.matchAll(/data-export="([^"]+)"/g)].map((m) => m[1])).toEqual(["single-file", "folder-viewer", "visitors", "zip", "deposit"]);
  expect(row(body, "single-file")).toContain("Send it to somebody to read");
  expect(row(body, "visitors")).toContain("It holds only what visitors see.");
  expect(row(body, "visitors")).toContain("about 20 MB"); // at the quality that is chosen
  expect(row(body, "zip")).toContain("This copy has your 1 hidden item too.");
  expect(row(body, "zip")).not.toContain("about"); // its size was measured without the hidden item
  expect(row(body, "deposit")).toContain("so your 1 hidden item is not in this copy");
  expect(words(body)).toContain("1 hidden item is not in the copies for visitors."); // the list has the working copy and the backup too
  expect(words(body)).not.toContain("visitors do not get");
  expect(body).toContain('href="#/maps/about"');
  expect(menu({})).not.toContain('data-export="visitors"');
  expect(row(menu({}), "zip")).not.toContain("hidden");
});

it("the names that visitors see under the notes, before each copy for them, with the way to take one off", () => {
  const said = (names: string[], props = {}) => words(render(PublishNotes, { props: { toKnow: { ...toKnow, hidden: { items: [], links: [], sections: [], empty: [] }, named: [], twoVersions: null, names }, ...props } }).body).trim();
  expect(said([])).toBe("");
  expect(said(["Sam"])).toBe("Visitors see the name “Sam” under notes. Your own name comes from “Your name” in Library details. If you empty it, a note keeps the name that it has until you change that note.");
  expect(said(["Sam", "Robin"], { among: true })).toMatch(/^Visitors see the names “Sam” and “Robin” under notes\./);
  expect(words(menu({ toKnow: { ...toKnow, names: ["Sam"] } }))).toContain("Visitors see the name “Sam” under notes.");
});

it("before a copy for visitors: what stays here, what it does to the rest, and what nobody chose yet", () => {
  const said = (props: object) => words(render(PublishNotes, { props: { toKnow: null, ...props } }).body).trim();
  expect(said({ toKnow, onreview: nothing })).toBe("1 hidden item stays here: visitors do not get its picture, its details or its notes. “Maps” goes online without any item, because all of its items are hidden. The title of “maps” is still the name of a hidden file. Visitors see it. Open About 1 link to a hidden item becomes plain text.“the letter” in “Post” 1 note has two versions, in “Post”. Visitors see both until you choose one in Review. Open Review");
  expect(said({ toKnow })).not.toContain("Open Review");
  expect(said({})).toBe("");
  const address = { ...toKnow, named: [{ slug: "maps", title: "Post", byTitle: false, byAddress: true }] };
  expect(said({ toKnow: address })).toContain("Open About"); // the address is a field there
  const same = { ...toKnow, same: [{ label: "Letter", id: "1", slug: "box", title: "Box one", objectId: "2" }] };
  expect(said({ toKnow: same })).toContain("“Letter” is also in “Box one”, and visitors see it there.");
  expect(said({ toKnow: same })).not.toContain("Hide there too");
  expect(said({ toKnow: same, onhidetoo: nothing })).toContain("Hide there too");
  expect(said({ toKnow: { hidden: { items: [], links: [], sections: [], empty: [] }, named: [], same: [], twoVersions: null } })).toBe("");
});

it("the window of the file for visitors gives no link before it has an address", () => {
  const { body } = render(ZipForVisitors, { props: { onclose: nothing, children: (() => {}) as never } });
  expect(words(body)).toContain("It is not online yet.");
  expect(body).not.toContain("archie-viewer.js");
});

it("asks what goes into the copy, and stands on the exhibit that the window was opened from", () => {
  const exhibits = [{ slug: "letters", title: "Letters" }, { slug: "maps", title: "Maps" }];
  const part = (props: object) => { const body = menu({ exhibits, onchoose: nothing, ...props }); return body.slice(body.indexOf("<fieldset"), body.indexOf("</fieldset>")); };
  const chosen = (html: string) => html.split("<label").slice(1).filter((l) => /type="radio"[^>]*checked/.test(l)).map((l) => words(`<label${l.split("</label>")[0]}`).trim());
  const one = part({ only: "letters", about: "letters" });
  expect(chosen(one)).toEqual(["This exhibit: Letters"]);
  expect(words(one)).toContain("The whole library: 2 exhibits");
  expect(one).not.toContain("<select");
  expect(chosen(part({}))).toEqual(["The whole library: 2 exhibits"]);
  expect(part({})).toContain("<select"); // from the library, the exhibit is chosen here
  expect(menu({ exhibits: exhibits.slice(0, 1), onchoose: nothing })).not.toContain("What goes into the copy");
});

it("says which links lose their place in a copy of one exhibit", () => {
  const nothingHidden = { hidden: { items: [], links: [], sections: [], empty: [] }, named: [], same: [], twoVersions: null };
  const { body } = render(PublishNotes, { props: { toKnow: { ...nothingHidden, left: [{ text: "the mill", name: "Letters" }] } } });
  expect(words(body).trim()).toBe("1 link to an exhibit that is not in the copy becomes plain text.“the mill” in “Letters”");
});
it("says that the first page will be empty, and where to change that", () => {
  const nothingHidden = { hidden: { items: [], links: [], sections: [], empty: [] }, named: [], same: [], twoVersions: null };
  const said = (...unseen: { slug: string; title: string }[]) => words(render(PublishNotes, { props: { toKnow: { ...nothingHidden, unseen } } }).body).trim();
  const letters = { slug: "letters", title: "Letters" };
  expect(said(letters)).toBe("The first page shows no exhibit, because “Letters” is hidden from the public gallery. Visitors need the direct link to it. Open About");
  expect(said(letters, { slug: "maps", title: "Maps" })).toBe("The first page shows no exhibit, because all 2 are hidden from the public gallery. Visitors need the direct links to them. You can change this on the About page of each exhibit.");
  expect(said()).toBe("");
});
it("says before any copy which items are on another server, also beside the copies to keep", () => {
  const away = { hidden: { items: [], links: [], sections: [], empty: [] }, named: [], same: [], twoVersions: null, elsewhere: [{ slug: "maps", label: "Northumbria", kind: "map" as const, sections: [] }] };
  for (const purpose of [undefined, "give", "keep"]) expect(words(menu({ toKnow: away, purpose })).split("The map “Northumbria” is on another server").length).toBe(2);
  expect(row(menu({ toKnow: away }), "single-file")).toContain("1 item does not show in it");
  expect(row(menu({ toKnow: { ...away, elsewhere: [] } }), "single-file")).not.toContain("does not show");
  expect(words(render(PublishNotes, { props: { toKnow: away } }).body).trim()).toBe(""); // visitors of a website have internet
});
