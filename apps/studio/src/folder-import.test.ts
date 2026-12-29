import { describe, it, expect } from "vitest";
import {
  folderNameFrom, inferredMime, isHiddenPath, isImportableMedia, planFolderImportGroups,
  summarizeFolderFiles, folderGroupCount, planOneExhibit,
  leftOutMessage, leftOutOf,
  type PickedFile,
} from "./folder-import.js";

const f = (relativePath: string, type = "") => ({ name: relativePath.split("/").pop() ?? "", relativePath, type });

describe("folderNameFrom — the picked folder names the exhibit", () => {
  it("takes the root segment webkitdirectory prefixes onto every file", () => {
    expect(folderNameFrom([f("Voynich Scans/page-1.jpg")])).toBe("Voynich Scans");
  });
  it("falls back when the list is empty", () => {
    expect(folderNameFrom([])).toBe("Untitled exhibit");
  });
  it("a slashless path (bare filename) titles the exhibit without the extension", () => {
    expect(folderNameFrom([f("photo.jpg")])).toBe("photo");
  });
});

describe("inferredMime — what ingest will see", () => {
  it("passes File.type through when present", () => {
    expect(inferredMime(f("a/x.weird", "image/png"))).toBe("image/png");
  });
  it("infers from the extension when File.type is empty (the plan and ingest must agree)", () => {
    expect(inferredMime(f("a/scan.tiff"))).toBe("image/tiff");
    expect(inferredMime(f("a/rec.mp3"))).toBe("audio/mpeg");
    expect(inferredMime(f("a/notes.txt"))).toBe("");
  });
});

describe("isImportableMedia — MIME first, extension fallback", () => {
  it("accepts images/audio/video by MIME", () => {
    expect(isImportableMedia(f("a/x.weird", "image/png"))).toBe(true);
    expect(isImportableMedia(f("a/x.weird", "audio/mpeg"))).toBe(true);
  });
  it("accepts by extension when the browser leaves File.type empty", () => {
    expect(isImportableMedia(f("a/page.tiff"))).toBe(true);
    expect(isImportableMedia(f("a/rec.mp3"))).toBe(true);
  });
  it("accepts .aac and .opus recordings the browser leaves untyped", () => {
    expect(isImportableMedia(f("a/rec.aac"))).toBe(true);
    expect(isImportableMedia(f("a/rec.OPUS"))).toBe(true);
  });
  it("rejects non-media", () => {
    expect(isImportableMedia(f("a/notes.txt"))).toBe(false);
    expect(isImportableMedia(f("a/data.json", "application/json"))).toBe(false);
  });
});

describe("isHiddenPath — dotfiles and OS junk never become objects", () => {
  it("flags hidden segments anywhere in the path", () => {
    expect(isHiddenPath("scans/.thumbnails/t1.jpg")).toBe(true);
    expect(isHiddenPath("scans/.DS_Store")).toBe(true);
    expect(isHiddenPath("__MACOSX/scans/page.jpg")).toBe(true);
    expect(isHiddenPath("scans/Thumbs.db")).toBe(true);
    expect(isHiddenPath("scans/desktop.ini")).toBe(true);
  });
  it("passes normal paths", () => {
    expect(isHiddenPath("scans/page-1.jpg")).toBe(false);
  });
});

describe("planFolderImportGroups — one exhibit per subfolder (slice B)", () => {
  it("splits first-level subfolders into exhibits, loose files into a root-named one", () => {
    const groups = planFolderImportGroups([
      f("Box 7/2-verso/b.jpg", "image/jpeg"),
      f("Box 7/loose.jpg", "image/jpeg"),
      f("Box 7/1-recto/a.jpg", "image/jpeg"),
      f("Box 7/1-recto/.DS_Store"),
      f("Box 7/1-recto/._a.jpg", "image/jpeg"),
      f("Box 7/1-recto/notes.txt"),
    ]);
    expect(groups.map((g) => g.name)).toEqual(["Box 7", "1-recto", "2-verso"]);
    expect(groups[0]!.files.map((x) => x.name)).toEqual(["loose.jpg"]);
    expect(groups[1]!.files.map((x) => x.name)).toEqual(["a.jpg"]);
  });
  it("deeper nesting stays inside its first-level subfolder", () => {
    const groups = planFolderImportGroups([
      f("root/sub/deep/x.jpg", "image/jpeg"),
      f("root/sub/y.jpg", "image/jpeg"),
    ]);
    expect(groups).toHaveLength(1);
    expect(groups[0]!.name).toBe("sub");
    expect(groups[0]!.files).toHaveLength(2);
  });
  it("orders by EXIF capture date when EVERY file has one (shot order beats filename order)", () => {
    const groups = planFolderImportGroups([
      { ...f("trip/IMG_100.jpg", "image/jpeg"), capturedAt: 3000 },
      { ...f("trip/IMG_099.jpg", "image/jpeg"), capturedAt: 5000 },
      { ...f("trip/IMG_101.jpg", "image/jpeg"), capturedAt: 1000 },
    ]);
    expect(groups[0]!.files.map((x) => x.name)).toEqual(["IMG_101.jpg", "IMG_100.jpg", "IMG_099.jpg"]);
  });
  it("ANY missing date falls back to natural path order for the whole group (predictable scans)", () => {
    const groups = planFolderImportGroups([
      { ...f("box/page-10.jpg", "image/jpeg"), capturedAt: 1000 },
      { ...f("box/page-2.jpg", "image/jpeg"), capturedAt: null },
    ]);
    expect(groups[0]!.files.map((x) => x.name)).toEqual(["page-2.jpg", "page-10.jpg"]);
  });
});

describe("planFolderImportGroups — mixed camera rolls (review r9)", () => {
  it("AV files never veto shot-time ordering: dated images sort by date, AV appends after", () => {
    const groups = planFolderImportGroups([
      { ...f("roll/clip.mp4", "video/mp4") },
      { ...f("roll/IMG_2.jpg", "image/jpeg"), capturedAt: 9000 },
      { ...f("roll/IMG_1.jpg", "image/jpeg"), capturedAt: 1000 },
    ]);
    expect(groups[0]!.files.map((x) => x.name)).toEqual(["IMG_1.jpg", "IMG_2.jpg", "clip.mp4"]);
  });
  it("a loose-files root name colliding with a subfolder gets suffixed", () => {
    const groups = planFolderImportGroups([
      f("Box/Box/a.jpg", "image/jpeg"),
      f("Box/b.jpg", "image/jpeg"),
    ]);
    expect(groups.map((g) => g.name).sort()).toEqual(["Box", "Box (loose files)"]);
  });
});

describe("summarizeFolderFiles — the create dialog's folder-path summary card (Archie-51cc)", () => {
  it("counts by kind across the WHOLE folder, ignoring subfolder grouping", () => {
    const s = summarizeFolderFiles([
      f("Box 7/1-recto/a.jpg", "image/jpeg"),
      f("Box 7/2-verso/b.jpg", "image/jpeg"),
      f("Box 7/clip.mp3", "audio/mpeg"),
      f("Box 7/1-recto/.DS_Store"),
      f("Box 7/notes.txt"),
    ]);
    expect(s).toEqual({ name: "Box 7", fromFolder: true, total: 3, images: 2, audio: 1, video: 0 });
  });
  it("an empty (no importable media) folder summarizes to zero, not a crash", () => {
    expect(summarizeFolderFiles([f("Empty/notes.txt")])).toEqual({ name: "Empty", fromFolder: true, total: 0, images: 0, audio: 0, video: 0 });
  });
  it("names a lone loose file after itself, and gives several loose files no name", () => {
    expect(summarizeFolderFiles([f("IMG_1001.jpg", "image/jpeg")])).toMatchObject({ name: "IMG_1001", fromFolder: false });
    expect(summarizeFolderFiles([f("IMG_1001.jpg", "image/jpeg"), f("IMG_1002.jpg", "image/jpeg")])).toMatchObject({ name: "", fromFolder: false, total: 2 });
  });
  it("does not name a drop after one of its parts when it mixes folders or loose files", () => {
    expect(summarizeFolderFiles([f("a.jpg", "image/jpeg"), f("Box/b.jpg", "image/jpeg")])).toMatchObject({ name: "", fromFolder: false });
    expect(summarizeFolderFiles([f("Box/a.jpg", "image/jpeg"), f("Crate/b.jpg", "image/jpeg")])).toMatchObject({ name: "", fromFolder: false });
  });
});

describe("folderGroupCount — drives the progressive-disclosure grouping choice (Archie-8482)", () => {
  it("is 1 for a folder with only loose top-level media (nothing to choose between)", () => {
    expect(folderGroupCount([f("Loose/a.jpg", "image/jpeg"), f("Loose/b.jpg", "image/jpeg")])).toBe(1);
  });
  it("is >1 once first-level subfolders hold media — the create dialog offers the choice", () => {
    expect(folderGroupCount([
      f("Box 7/1-recto/a.jpg", "image/jpeg"),
      f("Box 7/2-verso/b.jpg", "image/jpeg"),
    ])).toBe(2);
  });
});

describe("planOneExhibit", () => {
  const plan = (...files: PickedFile[]) => planOneExhibit(files).map(({ file, folder }) => `${folder} > ${file.name}`);
  const jpg = (path: string, capturedAt?: number) => ({ ...f(path, "image/jpeg"), ...(capturedAt !== undefined ? { capturedAt } : {}) });

  it("goes folder by folder in natural order, loose files first, and keeps each folder's name", () => {
    expect(plan(jpg("Archive/Box 10/1.jpg"), jpg("Archive/Box 2/2.jpg"), jpg("Archive/Box 2/10.jpg"), jpg("Archive/Box 2/1.jpg"), jpg("Archive/cover.jpg"), f("Archive/Box 2/list.docx", "")))
      .toEqual([" > cover.jpg", "Box 2 > 1.jpg", "Box 2 > 2.jpg", "Box 2 > 10.jpg", "Box 10 > 1.jpg"]);
  });
  it("keeps a folder inside a folder with it", () => {
    expect(plan(jpg("A/Box 1 b/1.jpg"), jpg("A/Box 1/verso/1.jpg"), jpg("A/Box 1/1.jpg"), jpg("A/Box 1/recto/1.jpg")))
      .toEqual(["Box 1 > 1.jpg", "Box 1/recto > 1.jpg", "Box 1/verso > 1.jpg", "Box 1 b > 1.jpg"]);
  });
  it("sorts photos by their time inside a folder, never across folders", () => {
    expect(plan(jpg("A/May/a.jpg", 9), jpg("A/May/b.jpg", 3), jpg("A/June/c.jpg", 5))).toEqual(["June > c.jpg", "May > b.jpg", "May > a.jpg"]);
  });
  it("names the folders when several were dropped, and none when there is only one", () => {
    expect(plan(jpg("May/a.jpg"), jpg("June/b.jpg"))).toEqual(["June > b.jpg", "May > a.jpg"]);
    expect(plan(jpg("May/a.jpg"), jpg("May/b.jpg"))).toEqual([" > a.jpg", " > b.jpg"]);
  });
});

describe("what is left out of a pick", () => {
  const f = (relativePath: string) => ({ name: relativePath.split("/").pop()!, relativePath, type: "" });
  it("is each file that is no media, but not the files of the system", () => {
    expect(leftOutOf([f("Box/1.jpg"), f("Box/list.docx"), f("Box/.DS_Store"), f("Box/.thumbnails/x"), f("Box/Guide.pdf")])).toEqual(["list.docx", "Guide.pdf"]);
  });
  it("is said with names, the PDFs first, and what to do with them", () => {
    expect(leftOutMessage(["a.txt"])).toBe("1 file is left out: “a.txt”. Archie takes only images, audio and video.");
    expect(leftOutMessage(["a.txt", "b.txt", "c.txt", "Guide.pdf", "Map.pdf"])).toBe(
      "5 files are left out: “Guide.pdf”, “Map.pdf”, “a.txt” and 2 more. Archie takes only images, audio and video. To add a PDF, save its pages as images, and add those.");
  });
});
