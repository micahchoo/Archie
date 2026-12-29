// The rule for the desktop app as well, which no browser test reaches: both use the same Filesystem seam.
import { expect, it } from "vitest";
import { MemoryFilesystem, mintObjectId, publishLibrary, type Library } from "@render/core";
import { WrongFolderError, folderNameFor, librariesInside, likeSitesIn, olderSiteIn, placeInside } from "./folder-place.js";
import { libraryAmong } from "./library-file.js";
import { writeMirrorToken } from "./mirror-stamp.js";
import { withRelativePath } from "./webkit-relative-path.js";

const library = (title: string, id: string = mintObjectId()) => ({ id: "lib", title, exhibits: [{ id: "ex", slug: "photos", title: "Photos", objects: [{ id, label: "One", source: "https://example.org/1.jpg", width: 4, height: 4 }] }] }) as unknown as Library;
const put = async (fs: MemoryFilesystem, path: string, text = "mine") => {
  const names = path.split("/"), leaf = names.pop()!;
  let dir = await fs.root();
  for (const n of names) dir = await dir.getDirectory(n, { create: true });
  const w = await (await dir.getFile(leaf, { create: true })).writable();
  await w.write(text); await w.close();
};
const publish = (fs: MemoryFilesystem, lib: Library) => publishLibrary(fs, lib, () => []);

it("uses an empty folder itself, also with the system's own files in it", async () => {
  const fs = new MemoryFilesystem();
  expect(await placeInside(fs, library("Marsh"), "library")).toBeNull();
  await put(fs, ".DS_Store"); await put(fs, "desktop.ini"); await put(fs, ".git/HEAD");
  expect(await placeInside(fs, library("Marsh"), "library")).toBeNull();
});

it("goes into a new folder beside the person's files, with a number when the name is taken in any case", async () => {
  const fs = new MemoryFilesystem();
  await put(fs, "index.html");
  expect(await placeInside(fs, library("Marsh"), "library")).toBe("Marsh");
  await put(fs, "marsh");
  await put(fs, "Marsh 2/x");
  expect(await placeInside(fs, library("Marsh"), "library")).toBe("Marsh 3");
});

it("uses the folder of this library again, and not that of another one", async () => {
  const mine = library("Marsh"), fs = new MemoryFilesystem();
  await publish(fs, mine);
  expect(await placeInside(fs, { ...mine, title: "New name" }, "library")).toBeNull();
  expect(await placeInside(fs, library("Hill"), "library")).toBe("Hill");
});

it("uses the folder of this library again when each exhibit has another address since", async () => {
  const mine = library("Marsh"), fs = new MemoryFilesystem(), moved = { ...mine, exhibits: mine.exhibits.map((e) => ({ ...e, slug: "harbour" })) };
  await publish(fs, mine);
  expect(await placeInside(fs, moved, "library")).toBeNull();
  const site = new MemoryFilesystem();
  await publishLibrary(site, mine, () => [], { presentOnly: true });
  await put(site, "viewer.html", "<!doctype html>");
  expect(await placeInside(site, moved, "site")).toBeNull();
  expect(await placeInside(site, library("Hill"), "site")).toBe("Hill website");
});

it("knows a library of examples again by its mark, and does not take the one of somebody else for it", async () => {
  // The items of a kept example have the same ids in every library.
  const mine = library("Marsh", "ex-voynich.o1"), fs = new MemoryFilesystem();
  await publishLibrary(fs, mine, () => [], { presentOnly: true, libraryMark: "MINE" });
  await put(fs, "viewer.html", "<!doctype html>");
  expect(await placeInside(fs, mine, "site", "Docs", "MINE")).toBeNull();
  for (const mark of ["THEIRS", undefined]) expect(await placeInside(fs, library("Hill", "ex-voynich.o1"), "site", "Docs", mark)).toBe("Hill website");
  expect(await placeInside(fs, library("Hill", "other.o1"), "site", "Docs", "MINE")).toBe("Hill website"); // a mark without one item in common is no proof
  const save = new MemoryFilesystem();
  await publishLibrary(save, mine, () => [], { libraryMark: "MINE" });
  expect(await placeInside(save, mine, "library", "Docs", "MINE")).toBeNull();
  expect(await placeInside(save, library("Hill", "ex-voynich.o1"), "library", "Docs", "THEIRS")).toBe("Hill");
});

it("says that the chosen folder already has a website with the same items, when nothing tells whose it is", async () => {
  const mine = library("Marsh", "ex-voynich.o1"), fs = new MemoryFilesystem();
  await publishLibrary(fs, mine, () => [], { presentOnly: true }); // from an Archie that wrote no mark
  await put(fs, "viewer.html", "<!doctype html>");
  expect(await placeInside(fs, mine, "site", "Docs", "MINE")).toBe("Marsh website");
  expect(await likeSitesIn(fs, mine)).toEqual([{ name: null, hidden: [], canReplace: true }]);
  expect(await likeSitesIn(fs, library("Hill", "other.o1"))).toEqual([]);
  expect(await likeSitesIn(new MemoryFilesystem(), mine)).toEqual([]);
});

it("finds such a website in a folder that the export itself would name, and says which hidden items it still has", async () => {
  const mine = library("Marsh", "ex-voynich.o1"), fs = new MemoryFilesystem();
  mine.exhibits[0]!.objects[0]!.hidden = true;
  const inside = async (name: string) => { const dir = await (await fs.root()).getDirectory(name, { create: true }); return { root: async () => dir } as unknown as MemoryFilesystem; };
  const shown = library("Marsh", "ex-voynich.o1");
  const site = async (name: string, libraryMark?: string) => { await publishLibrary(await inside(name), shown, () => [], { presentOnly: true, libraryMark }); await put(await inside(name), "viewer.html", "<!doctype html>"); };
  await put(fs, "letter.txt");
  await site("Marsh website"); // no mark, or the mark of a browser that forgot it
  await site("Holiday");
  expect(await placeInside(fs, mine, "site", "Docs", "MINE")).toBe("Marsh website 2");
  expect(await likeSitesIn(fs, mine, "MINE")).toEqual([{ name: "Marsh website", hidden: ["One"], canReplace: true }]);
  await site("Marsh website 2", "MINE"); // its own, which it writes again
  await site("Marsh website 3", "THEIRS");
  expect((await likeSitesIn(fs, mine, "MINE")).map((s) => s.name)).toEqual(["Marsh website", "Marsh website 3"]);
  await (await fs.root()).remove("Marsh website"); // the person deleted the first: the others are found all the same
  expect((await likeSitesIn(fs, mine, "MINE")).map((s) => s.name)).toEqual(["Marsh website 3"]);
  expect(await placeInside(fs, mine, "site", "Docs", "MINE")).toBe("Marsh website 2");
  await site("Marsh website");
  await writeMirrorToken(await inside("Marsh website"), "t"); // a save under it: never written over
  expect((await likeSitesIn(fs, mine, "MINE"))[0]).toEqual({ name: "Marsh website", hidden: ["One"], canReplace: false });
});

it("a folder that a newer Archie wrote gets no folder in it: the writer refuses that one", async () => {
  const mine = library("Marsh"), fs = new MemoryFilesystem();
  await publish(fs, mine);
  await put(fs, "archie.json", JSON.stringify({ format: "archie-library", version: 999, generator: "archie" }));
  expect(await placeInside(fs, mine, "library")).toBeNull();
  await expect(publish(fs, mine)).rejects.toThrow(/newer version/);
});

it("a site replaces the last site of this library, and never its working folder", async () => {
  const mine = library("Marsh"), fs = new MemoryFilesystem(), site = new MemoryFilesystem();
  await put(fs, "letter.txt");
  await publish(site, mine);
  const dir = await (await fs.root()).getDirectory("Marsh website", { create: true });
  const inside = { root: async () => dir } as unknown as MemoryFilesystem;
  await publishLibrary(inside, mine, () => [], { presentOnly: true });
  expect(await placeInside(fs, mine, "site")).toBe("Marsh website");
  expect(await placeInside(fs, mine, "library")).toBe("Marsh");
  await publish(inside, mine); // a save, also when it has no stamp: a zip that was unpacked, or an older Archie
  expect(await placeInside(fs, mine, "site")).toBe("Marsh website 2");
  await writeMirrorToken(inside, "t");
  expect(await placeInside(fs, mine, "site")).toBe("Marsh website 2");
});

it("a website and a saved library never share a folder: earlier versions would go online, or be lost", async () => {
  const mine = library("Marsh"), site = new MemoryFilesystem(), save = new MemoryFilesystem();
  await publishLibrary(site, mine, () => [], { presentOnly: true }); await put(site, "viewer.html", "<!doctype html>");
  await publish(save, mine);
  await expect(placeInside(site, mine, "library", "Docs")).rejects.toThrow("“Docs” is a website that Archie made");
  await expect(placeInside(site, library("Hill"), "library", "Docs")).rejects.toThrow(WrongFolderError); // a folder inside goes online with it
  await expect(placeInside(save, mine, "site", "Docs")).rejects.toThrow("“Docs” holds a saved Archie library");
  expect(await placeInside(site, mine, "site", "Docs")).toBeNull();
  expect(await placeInside(save, mine, "library", "Docs")).toBeNull();
});

it("finds the website of an older Archie, which keeps its folder and its deleted notes", async () => {
  const mine = library("Marsh"), fs = new MemoryFilesystem();
  const inside = async (name: string) => { const dir = await (await fs.root()).getDirectory(name, { create: true }); return { root: async () => dir } as unknown as MemoryFilesystem; };
  expect(await olderSiteIn(fs, mine)).toBeNull();
  await publish(await inside("Marsh website"), mine); // a save has no reader
  expect(await olderSiteIn(fs, mine)).toBeNull();
  await put(await inside("Marsh website"), "viewer.html", "<!doctype html>");
  expect([await placeInside(fs, mine, "site"), await olderSiteIn(fs, mine)]).toEqual(["Marsh website 2", "Marsh website"]);
  await publishLibrary(await inside("Marsh website 2"), mine, () => [], { presentOnly: true });
  expect([await placeInside(fs, mine, "site"), await olderSiteIn(fs, mine)]).toEqual(["Marsh website 2", "Marsh website"]);
  expect(await olderSiteIn(fs, library("Marsh", "01KX0000000000000000000009"))).toBeNull(); // another library with the same title
});

it("a website goes only where a website is for certain: an older Archie could put one over a save", async () => {
  const mine = library("Marsh"), older = new MemoryFilesystem(), both = new MemoryFilesystem();
  await publish(older, mine); await put(older, "viewer.html", "<!doctype html>"); // with its history, and no mark of a website
  await expect(placeInside(older, mine, "site", "Docs")).rejects.toThrow("“Docs” has a website from an older Archie, and it may hold your saved library too");
  await publishLibrary(both, mine, () => [], { presentOnly: true }); await put(both, "viewer.html", "<!doctype html>");
  await writeMirrorToken(both, "t");
  await expect(placeInside(both, mine, "site", "Docs")).rejects.toThrow("“Docs” holds a saved Archie library");
  const fails = { root: async () => { const d = await both.root(); return { getDirectory: d.getDirectory.bind(d), remove: d.remove.bind(d), entries: () => d.entries(), getFile: async (n: string) => { if (n.startsWith(".archie")) throw new Error("the disk did not answer"); return d.getFile(n); } }; } };
  await expect(placeInside(fails, mine, "site", "Docs")).rejects.toThrow("the disk did not answer"); // not the same as no save
});

it("a title becomes a name that every system takes", () => {
  expect(folderNameFor("Lower Marsh: 1931/32?")).toBe("Lower Marsh 1931 32");
  expect(folderNameFor("  ..  ")).toBe("Archie Library");
  expect(folderNameFor("NUL")).toBe("Archie Library");
  expect(folderNameFor("x".repeat(300))).toHaveLength(80);
});

it("finds what can be opened in a folder that is no library", async () => {
  const fs = new MemoryFilesystem();
  await put(fs, "photos.zip");
  expect(await librariesInside(fs)).toEqual({ folders: [], files: ["photos.zip"] }); // alone, so it may have been renamed
  await put(fs, "letter.txt");
  expect(await librariesInside(fs)).toEqual({ folders: [], files: [] });
  await put(fs, "marsh.archie (1).zip");
  await publish({ root: async () => (await fs.root()).getDirectory("Marsh", { create: true }) } as unknown as MemoryFilesystem, library("Marsh"));
  expect(await librariesInside(fs)).toEqual({ folders: ["Marsh"], files: ["marsh.archie (1).zip"] });
});

it("tells a library from media among dropped files", () => {
  const f = (path: string) => withRelativePath(new File(["x"], path.split("/").at(-1)!), path);
  const zip = f("marsh.archie.zip");
  expect(libraryAmong([zip], true)).toBe(zip);
  expect(libraryAmong([f("Mail/marsh.archie.zip"), f("Mail/photos.zip")], true)).toMatchObject({ name: "marsh.archie.zip" });
  expect(libraryAmong([zip, f("a.jpg")], true)).toBeNull();
  expect(libraryAmong([f("notes.txt")], true)).toBeNull();
  expect(libraryAmong([zip, f("hill.archie.zip")], true)).toContain("“marsh.archie.zip”, “hill.archie.zip”");
  expect(libraryAmong([f("a.zip"), f("b.zip")], true)).toContain("Unzip");
  const folder = [f("Marsh/archie.json"), f("Marsh/exhibits.json"), f("Marsh/photos/assets/1.jpg")];
  expect(libraryAmong(folder, true)).toContain("“Open a library folder…”");
  expect(libraryAmong(folder, false)).toContain(".archie.zip");
});

it("keeps the website of the whole library when one exhibit of it goes into a folder", async () => {
  const mine = library("Marsh"), more = library("x", "ex-voynich.o1").exhibits.map((e) => ({ ...e, slug: "maps" }));
  const whole = { ...mine, exhibits: [...mine.exhibits, ...more] } as Library, one = { ...mine, title: "Photos" } as Library;
  const site = async (fs: MemoryFilesystem, name: string | null, lib: Library) => {
    const dir = name === null ? await fs.root() : await (await fs.root()).getDirectory(name, { create: true }), there = { root: async () => dir } as unknown as MemoryFilesystem;
    await publishLibrary(there, lib, () => [], { presentOnly: true, libraryMark: "MINE" });
    await put(there, "viewer.html", "<!doctype html>");
  };
  const fs = new MemoryFilesystem();
  await site(fs, null, whole);
  await expect(placeInside(fs, one, "part", "Site", "MINE")).rejects.toThrow("“Site” is a website with more exhibits");
  await expect(placeInside(fs, one, "part", "Site")).rejects.toThrow(WrongFolderError); // nor when nothing proves whose it is
  const above = new MemoryFilesystem();
  await put(above, "letter.txt");
  await site(above, "Photos website", { ...whole, title: "Photos" } as Library);
  expect(await placeInside(above, one, "part", "Docs", "MINE")).toBe("Photos website 2");
  expect(await likeSitesIn(above, one, undefined, true)).toEqual([]); // so nobody is asked to replace it
  await site(above, "Photos website 2", one);
  expect(await placeInside(above, one, "part", "Docs", "MINE")).toBe("Photos website 2"); // its own, again
});
