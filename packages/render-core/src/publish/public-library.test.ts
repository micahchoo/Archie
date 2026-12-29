// D1: what `publicLibrary` gives back knows nothing of a hidden item. `hidden-item.test.ts` looks for it in the files.
import { describe, expect, it } from "vitest";
import { publicLibrary } from "./public-library.js";
import { appendDelete, appendEdit, appendNew } from "../spine/log.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId } from "../wadm/brand.js";
import type { AObject, Exhibit, Library } from "../model/model.js";
import type { AnnotationLog } from "../wadm/types.js";

const me = asClientId("me");
const item = (id: string, more: Partial<AObject> = {}): AObject => ({ id: asObjectId(id), source: `/assets/${id}.jpg`, label: `Item ${id}`, ...more });
const exhibit = (slug: string, objects: AObject[], more: Partial<Exhibit> = {}): Exhibit => ({ id: asExhibitId(`ex-${slug}`), slug, title: `Exhibit ${slug}`, objects, ...more });
const lib = (...exhibits: Exhibit[]): Library => ({ id: asLibraryId("l"), title: "L", exhibits });
const at = (slug: string, id: string) => `https://any.example/${slug}/canvas/${id}`;
let now = 1;
const note = (log: AnnotationLog, target: string, value = "words") => appendNew(log, { target, body: { type: "TextualBody", value }, lastEditor: me, now: now++ });
const bodies = (log: AnnotationLog) => log.map((r) => (r.body as { value: string }).value);
const hidden = { hidden: true as const };

describe("the library that visitors get", () => {
  it("is the very same one when nothing is hidden", () => {
    const l = lib(exhibit("a", [item("1")])), getLog = () => [];
    expect(publicLibrary(l, getLog)).toMatchObject({ library: l, getLog, hidden: { items: [], links: [], sections: [], empty: [] } });
    expect(publicLibrary(l, getLog).library).toBe(l);
  });

  it("has no file name of the author's disk, though nothing is hidden", () => {
    const l = lib(exhibit("a", [item("1", { fileName: "Visit to the clinic.jpg" })]));
    expect(JSON.stringify(publicLibrary(l, () => []).library)).not.toContain("clinic");
  });
  it("has no hidden item, and no note that is on one now", () => {
    const l = lib(exhibit("a", [item("1"), item("2", hidden)]));
    const on = note([], at("a", "2"), "on the hidden one");
    const shown = note(on.log, at("a", "1"), "on the shown one");
    const gone = note(shown.log, at("a", "2"), "deleted");
    const moved = note(appendDelete(gone.log, gone.record.logicalId, { lastEditor: me }).log, at("a", "2"), "moved, first");
    const log = appendEdit(moved.log, moved.record.logicalId, { target: at("a", "1"), body: { type: "TextualBody", value: "moved, now" }, lastEditor: me }).log;
    const p = publicLibrary(l, () => log);
    expect(p.library.exhibits[0]!.objects.map((o) => o.id)).toEqual(["1"]);
    // Nor what a note said while it was there. The version that stays keeps its number, because citations have it.
    expect(bodies(p.getLog("ex-a"))).toEqual(["on the shown one", "moved, now"]);
    expect(p.getLog("ex-a")[1]).toMatchObject({ version: 2, parent: null });
    expect(p.hidden.items).toEqual([{ exhibitSlug: "a", objectId: "2", label: "Item 2" }]);
    expect(l.exhibits[0]!.objects).toHaveLength(2); // the author's own library is as it was
  });

  it("keeps the words of a section about it, without the picture and the place in it", () => {
    const l = lib(exhibit("a", [item("1"), item("2", hidden)], { sections: [{ id: "s", title: "T", objectId: "2", start: "xywh=pixel:1,2,3,4", prose: "P" }, { id: "t", title: "U", objectId: "1", start: "xywh=pixel:5,6,7,8" }] }));
    const p = publicLibrary(l, () => []);
    expect(p.library.exhibits[0]!.sections).toEqual([{ id: "s", title: "T", objectId: "", prose: "P" }, { id: "t", title: "U", objectId: "1", start: "xywh=pixel:5,6,7,8" }]);
    expect(p.hidden.sections).toEqual([{ exhibitSlug: "a", sectionId: "s", title: "T" }]);
  });

  it("says which exhibit has nothing left to show", () => {
    const l = lib(exhibit("a", [item("1", hidden)]), exhibit("b", [item("1")]), exhibit("c", []));
    expect(publicLibrary(l, () => []).hidden.empty).toEqual([{ slug: "a", title: "Exhibit a" }]); // `c` never had one
  });

  describe("a link to it becomes plain text", () => {
    const secret = note([], at("a", "2"));
    const id = secret.record.logicalId;
    const l = (more: Partial<Exhibit>) => lib(exhibit("a", [item("1"), item("2", { ...hidden, originalName: "raw scan.tif" })]), exhibit("b", [item("2")], more));
    const getLog = (ex: string) => (ex === "ex-a" ? secret.log : []);
    const clean = (summary: string) => publicLibrary(l({ summary }), getLog).library.exhibits[1]!.summary;

    it.each([
      ["[it](archie:a/#/o/2)", "it"],
      [`[it](archie:a/#/a/${id}?t=5)`, "it"],
      ["[it](https://me.example/site/viewer.html#/a/o/2)", "it"],
      ["[it](https://me.example/site/a/index.html#object-2 \"a title\")", "it"],
      [`[it](../a/index.html#note-${id})`, "it"],
      [`[it](https://me.example/a/annotations/${id}/v1)`, "it"],
      ["![the scan](https://me.example/a/assets/2.jpg) and more", "the scan and more"],
      ["![the scan](https://me.example/a/assets/2.r1.webp) and more", "the scan and more"],
      ["![a poster](https://me.example/a/assets-thumb/2.mp4.jpg) and more", "a poster and more"],
      ["![the scan](/a/assets-original/raw%20scan.tif)", "the scan"],
      ["[![small](https://me.example/a/assets-thumb/2.jpg)](https://other.example/)", "[small](https://other.example/)"],
      ["See https://me.example/site/#/a/o/2.", "See "],
      ["<img src=\"https://me.example/a/2.jpg_files/9/0_0.jpg\">", "<img src=\"\">"],
    ])("%s", (from, to) => expect(clean(from)).toBe(to));

    it.each([
      "[it](archie:a/#/o/1)", "[it](archie:a/)", // the shown one, and the exhibit
      "[it](archie:b/#/o/2)", // an item of another exhibit with the same id
      "[it](https://other.example/2)", "2 and a/2 are words", "a/b/o/n",
    ])("not %s", (text) => expect(clean(text)).toBe(text));

    it("in every text: of the library, an item, a section, a reading, a detail and a note", () => {
      const link = "see [it](archie:a/#/o/2)";
      const log = note([], at("b", "2"), link).log;
      const full = { ...lib(exhibit("a", [item("1"), item("2", hidden)]), exhibit("b", [item("2", { summary: link, metadata: [{ label: "M", value: link }] })], {
        sections: [{ id: "s", title: "S", objectId: "2", prose: link }], readings: [{ id: "r", name: "R", prose: link, description: link }], requiredStatement: { label: "C", value: link },
      })), summary: link };
      const p = publicLibrary(full, (ex) => (ex === "ex-b" ? log : []));
      expect(JSON.stringify([p.library, p.getLog("ex-b")])).not.toContain("archie:");
      expect(p.hidden.links.map((x) => [x.in, x.name, x.text])).toEqual([
        ["library", "L", "it"], ["exhibit", "Exhibit b", "it"], ["item", "Item 2", "it"], ["item", "Item 2", "it"],
        ["section", "S", "it"], ["reading", "R", "it"], ["reading", "R", "it"], ["note", "Exhibit b", "it"],
      ]);
    });

    it("and an old wording of a note is changed too, but not told to the author", () => {
      const first = note([], at("b", "2"), "[it](archie:a/#/o/2)");
      const log = appendEdit(first.log, first.record.logicalId, { body: { type: "TextualBody", value: "nothing" }, lastEditor: me }).log;
      const p = publicLibrary(l({}), (ex) => (ex === "ex-b" ? log : secret.log));
      expect(bodies(p.getLog("ex-b"))).toEqual(["it", "nothing"]);
      expect(p.hidden.links).toEqual([]);
    });
  });

  describe("the cover", () => {
    const cover = (chosen: string, ...objects: AObject[]) => publicLibrary(lib(exhibit("a", objects, { cover: chosen })), () => []).library.exhibits[0]!.cover;
    const iiif = "https://iiif.example/2/info.json";
    it.each([
      ["/assets-thumb/2.jpg", item("2", hidden)],
      ["https://me.example/a/assets/2.jpg", item("2", hidden)],
      ["https://pics.example/x.jpg", item("2", { ...hidden, source: "https://pics.example/x.jpg" })],
      ["https://iiif.example/2/full/480,/0/default.jpg", item("2", { ...hidden, source: iiif })],
    ])("%s of a hidden item goes, so the next one is taken", (chosen, o) => expect(cover(chosen, item("1"), o)).toBeUndefined());
    it("stays when it is another picture, or when a shown item has the same file", () => {
      expect(cover("https://pics.example/y.jpg", item("2", hidden))).toBe("https://pics.example/y.jpg");
      expect(cover("/assets-thumb/2.jpg", item("1", { source: "/assets/2.jpg" }), item("2", hidden))).toBe("/assets-thumb/2.jpg");
    });
  });
});
