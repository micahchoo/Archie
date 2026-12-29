import { describe, expect, it } from "vitest";
import { appendDelete, appendEdit, appendNew } from "./log.js";
import { appendNewSection, sectionKey, type SectionLog } from "./structure.js";
import { readdressLog, readdressText, type Move } from "./readdress.js";
import { classifyLogical, mergeLogs } from "./merge.js";
import { toHistory } from "./serialize.js";
import { canvasIdFor } from "../iiif/canvasid.js";
import { encodeLinkRef } from "../link/link.js";
import { asClientId, asExhibitId, asLogicalId } from "../wadm/brand.js";
import type { AnnotationLog, GeoAnchor, W3CBody, W3CSelector, W3CTarget } from "../wadm/types.js";

const BASE = "https://archie.demo/";
const ada = asClientId("ada");
const text = (value: string): W3CBody => ({ type: "TextualBody", value, purpose: "commenting" });
const at = (slug: string, item: string, selector?: W3CSelector): W3CTarget => {
  const source = canvasIdFor(BASE, slug, item);
  return selector ? { source, selector } : source;
};
const media = (value: string): W3CSelector => ({ type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value });
const geo: GeoAnchor = { type: "bbox", west: 77.51, south: 17.9, east: 77.53, north: 17.92 };

type Kind = { name: string; item: string; selector?: W3CSelector; geo?: GeoAnchor };
const KINDS: Kind[] = [
  { name: "a box", item: "page", selector: media("xywh=pixel:10,20,30.5,40") },
  { name: "an outline", item: "page", selector: { type: "SvgSelector", value: '<svg><polygon points="1,2 3,4 5,6"/></svg>' } },
  { name: "a time in a film", item: "film", selector: media("t=12.5,14") },
  { name: "a place on a map", item: "map", selector: media("xywh=pixel:1,2,3,4"), geo },
  { name: "a whole item", item: "page" },
];
const idOf = (i: number) => asLogicalId(`01K${String(i).padStart(23, "0")}`);
/** One note of each kind, each with two versions. The last one is deleted. */
function lettersLog(): AnnotationLog {
  let log: AnnotationLog = [];
  KINDS.forEach((k, i) => {
    ({ log } = appendNew(log, { logicalId: idOf(i), target: at("letters", k.item, k.selector), ...(k.geo ? { geo: k.geo } : {}), body: [text(`first ${i}`)], lastEditor: ada, now: 1 + i }));
    ({ log } = appendEdit(log, idOf(i), { body: [text(`second ${i}, see [the film](${encodeLinkRef({ exhibitSlug: "letters", objectId: "film" })})`)], lastEditor: ada, now: 100 + i }));
  });
  return appendDelete(log, idOf(KINDS.length - 1), { lastEditor: ada, now: 999 }).log;
}
const nowhere = () => undefined;
const rename: Move[] = [{ from: { slug: "letters" }, to: { slug: "post" } }];
const back: Move[] = [{ from: { slug: "post" }, to: { slug: "letters" } }];
const source = (t: W3CTarget) => (typeof t === "string" ? t : t.source);

describe("readdressLog: a whole exhibit", () => {
  const log = lettersLog(), moved = readdressLog(log, rename, BASE, nowhere);

  it.each(KINDS.map((k, i) => [k.name, k, idOf(i)] as const))("%s keeps its exact place, in every version", (_, kind, id) => {
    const versions = moved.filter((r) => r.logicalId === id);
    expect(versions.length).toBeGreaterThan(1);
    for (const v of versions) {
      expect(v.target).toEqual(at("post", kind.item, kind.selector));
      if (!v.deleted) expect(v.geo).toEqual(kind.geo);
    }
  });
  it("changes only places and links: ids, authors, dates and the deleted note stay", () => {
    const rest = (l: AnnotationLog) => l.map(({ target: _t, body: _b, ...r }) => r);
    expect(rest(moved)).toEqual(rest(log));
    expect(moved.at(-1)).toMatchObject({ deleted: true });
  });
  it("changes the links in the words of a note, in every version", () => {
    expect(JSON.stringify(moved)).not.toContain("letters");
    expect(JSON.stringify(moved)).toContain("(archie:post/#/o/film)");
  });
  it("there and back again is the same log, byte for byte, as it is stored", () => {
    const stored = (l: AnnotationLog) => JSON.stringify(toHistory(l, { baseUrl: BASE }));
    expect(stored(readdressLog(moved, back, BASE, nowhere))).toBe(stored(log));
  });
  it("gives the same records back when nothing in them has to change", () => {
    const other = readdressLog(log, [{ from: { slug: "maps" }, to: { slug: "atlas" } }], BASE, nowhere);
    expect(other).toBe(log);
  });
});

describe("readdressLog: what it does not touch", () => {
  it.each(["letters-2", "my-letters", "Letters"])("the exhibit “%s” is not “letters”", (slug) => {
    const { log } = appendNew([], { target: at(slug, "page"), body: [text(`[x](archie:${slug}/#/o/page)`)], lastEditor: ada, now: 1 });
    expect(readdressLog(log, rename, BASE, nowhere)).toBe(log);
  });
  it("a place in another library, and a picture elsewhere, stay", () => {
    for (const target of ["https://other.example/letters/canvas/page", "https://archie.demo/letters/page", `${BASE}atlas/letters/canvas/page`]) {
      const { log } = appendNew([], { target, body: [], lastEditor: ada, now: 1 });
      expect(readdressLog(log, rename, BASE, nowhere)).toBe(log);
    }
  });
  it("keeps the fragment of a place that is one address", () => {
    const { log } = appendNew([], { target: `${at("letters", "page") as string}#xywh=1,2,3,4`, lastEditor: ada, now: 1 });
    expect(readdressLog(log, rename, BASE, nowhere)[0]!.target).toBe(`${BASE}post/canvas/page#xywh=1,2,3,4`);
  });
  it("a body that is not text stays", () => {
    const body: W3CBody = { type: "Image", id: "https://archie.demo/letters/canvas/page" };
    const { log } = appendNew([], { target: at("letters", "page"), body, lastEditor: ada, now: 1 });
    expect(readdressLog(log, rename, BASE, nowhere)[0]!.body).toEqual(body);
  });
});

describe("readdressLog: one item", () => {
  const move: Move[] = [{ from: { slug: "letters", objectId: "page" }, to: { slug: "post" } }];
  it("moves the notes of that item only", () => {
    const places = readdressLog(lettersLog(), move, BASE, nowhere).map((r) => source(r.target));
    expect(new Set(places)).toEqual(new Set([`${BASE}post/canvas/page`, `${BASE}letters/canvas/film`, `${BASE}letters/canvas/map`]));
  });
  it("an item whose id begins the same stays", () => {
    const { log } = appendNew([], { target: at("letters", "page2"), lastEditor: ada, now: 1 });
    expect(readdressLog(log, move, BASE, nowhere)).toBe(log);
  });
});

describe("joining two copies after one was renamed", () => {
  it("nothing is a conflict, and the edit of the colleague is ahead", () => {
    const shared = lettersLog();
    const mine = readdressLog(shared, rename, BASE, nowhere);
    const theirs = appendEdit(shared, idOf(0), { body: [text("theirs")], lastEditor: asClientId("bea"), now: 2000 }).log;
    const incoming = readdressLog(theirs, rename, BASE, nowhere);
    expect(classifyLogical(mine, incoming, idOf(0)).kind).toBe("fast-forward");
    expect(classifyLogical(mine, incoming, idOf(1)).kind).toBe("identical");
    const joined = mergeLogs(mine, incoming);
    expect(joined).toHaveLength(shared.length + 1);
    expect(new Set(joined.map((r) => source(r.target).split("/canvas/")[0]))).toEqual(new Set([`${BASE}post`]));
  });
});

describe("readdressText", () => {
  const n1 = idOf(1), n2 = idOf(2);
  const itemOfNote = (id: string) => ({ [n1]: "page", [n2]: "film" })[id];
  const item: Move[] = [{ from: { slug: "letters", objectId: "page" }, to: { slug: "post" } }];

  it("changes each kind of link to an exhibit that moves, and keeps the region and the time", () => {
    const links = (slug: string) => ["", "#/o/film", "#/s/s1", `#/a/${n1}`, `#/a/${n1}?xywh=1,2,3,4`, `#/a/${n2}?t=12.5,14`]
      .map((rest) => `[a](archie:${slug}/${rest})`).join(" and\n");
    expect(readdressText(links("letters"), rename, nowhere)).toBe(links("post"));
    expect(readdressText(links("letters-2"), rename, nowhere)).toBe(links("letters-2"));
  });
  it("with one item: only the links to it and to its notes", () => {
    const before = `[1](archie:letters/) [2](archie:letters/#/o/page) [3](archie:letters/#/o/film) [4](archie:letters/#/s/s1) [5](archie:letters/#/a/${n1}?t=3) [6](archie:letters/#/a/${n2})`;
    const after = `[1](archie:letters/) [2](archie:post/#/o/page) [3](archie:letters/#/o/film) [4](archie:letters/#/s/s1) [5](archie:post/#/a/${n1}?t=3) [6](archie:letters/#/a/${n2})`;
    expect(readdressText(before, item, itemOfNote)).toBe(after);
  });
  it("makes the moves at once: two exhibits can change places", () => {
    const swap: Move[] = [{ from: { slug: "a" }, to: { slug: "b" } }, { from: { slug: "b" }, to: { slug: "a" } }];
    expect(readdressText("[1](archie:a/) [2](archie:b/)", swap, nowhere)).toBe("[1](archie:b/) [2](archie:a/)");
  });
  it("an item that goes elsewhere does not go along with its exhibit", () => {
    const both: Move[] = [...rename, { from: { slug: "letters", objectId: "page" }, to: { slug: "maps" } }];
    expect(readdressText("[1](archie:letters/) [2](archie:letters/#/o/page)", both, nowhere)).toBe("[1](archie:post/) [2](archie:maps/#/o/page)");
  });
  it("there and back again leaves a link that was typed by hand as it was", () => {
    const md = "[a](archie:letters) [b](archie:letters/#/o/page?t=1)";
    expect(readdressText(md, rename, nowhere)).toBe(md.replaceAll("letters", "post"));
    expect(readdressText(readdressText(md, rename, nowhere), back, nowhere)).toBe(md);
  });
  it("leaves words, other links and broken links as they are", () => {
    const md = "archie:letters/ is no link. [w](https://x.test/letters/) [b](archie:letters/#/zz) [e](archie:) letters";
    expect(readdressText(md, rename, nowhere)).toBe(md);
  });
});

it("a section log takes the links in its prose along, in every version", () => {
  const key = sectionKey(asExhibitId("ex-x"), "s1");
  const log: SectionLog = appendNewSection([], { key, order: "m", objectId: "o", title: "T", prose: "[l](archie:letters/)", lastEditor: ada, modifiedAt: "t", now: 1 }).log;
  expect(log.map((r) => readdressText(r.prose!, rename, nowhere))).toEqual(["[l](archie:post/)"]);
});
