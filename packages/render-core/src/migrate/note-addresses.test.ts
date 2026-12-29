// A library that was opened from a website can hold notes at the address of that website. Studio looks for a note at its
// own address of the item, so such a note was stored and never shown.
import { describe, expect, it } from "vitest";
import { AnnotationSession } from "../session/session.js";
import { asClientId } from "../wadm/brand.js";
import { mergeLogs } from "../spine/merge.js";
import type { AnnotationLog, W3CTarget } from "../wadm/types.js";
import { toWorkingAddresses } from "./note-addresses.js";

const SITE = "https://mill.example/lib/", OTHER = "https://old.example/", HERE = "https://archie.demo/";
const BOX = { type: "FragmentSelector", value: "xywh=pixel:1,2,3,4" } as const;
const region = (source: string): W3CTarget => ({ type: "SpecificResource", source, selector: BOX }) as W3CTarget;
const say = (value: string) => ({ type: "TextualBody" as const, value });
const make = (fill: (s: AnnotationSession) => void): AnnotationLog => { const s = new AnnotationSession(asClientId("ann")); fill(s); return s.entries; };
const fix = (log: AnnotationLog) => toWorkingAddresses(log, "map", ["a", "b"]);
const source = (t: W3CTarget) => (typeof t === "string" ? t : t.source);

describe("toWorkingAddresses", () => {
  it.each<[string, W3CTarget, W3CTarget]>([
    ["a region", region(`${SITE}map/canvas/a`), region(`${HERE}map/canvas/a`)],
    ["a whole item", `${SITE}map/canvas/b`, `${HERE}map/canvas/b`],
    ["a part named in the address", `${SITE}map/canvas/a#xywh=1,2,3,4`, `${HERE}map/canvas/a#xywh=1,2,3,4`],
    ["a site that names no address", "map/canvas/a", `${HERE}map/canvas/a`],
  ])("brings %s to the address that Studio uses", (_name, target, wanted) => {
    expect(fix(make((s) => s.createNote({ target })))[0]!.target).toEqual(wanted);
  });

  it.each([
    ["an item that is not in the exhibit", `${SITE}map/canvas/gone`],
    ["another exhibit", `${SITE}letters/canvas/a`],
    ["an exhibit whose name only ends the same", `${SITE}geo-map/canvas/a`],
    ["a picture of a museum", "https://museum.example/iiif/7/canvas/p1"],
  ])("leaves a note on %s where it is", (_name, target) => {
    const log = make((s) => { s.createNote({ target }); s.createNote({ target: region(target) }); });
    expect(fix(log)).toBe(log);
  });

  it("changes nothing but the address, in each version and in a deleted note", () => {
    const log = make((s) => {
      const id = s.createNote({ target: region(`${SITE}map/canvas/a`), body: say("one [two](archie:map/#/n/x) https://mill.example/lib/map/canvas/a") });
      s.editNote(id, { body: say("two") });
      s.createNote({ target: region(`${OTHER}map/canvas/a`) }); // the copy was online at another address before
      s.deleteNote(s.createNote({ target: `${SITE}map/canvas/b` }));
    });
    const fixed = fix(log);
    expect(fixed.map((r) => source(r.target))).toEqual(log.map((r) => `${HERE}map/canvas/${source(r.target).at(-1)}`));
    expect(fixed.map(({ target: _, ...rest }) => rest)).toEqual(log.map(({ target: _, ...rest }) => rest));
    expect(fix(fixed)).toBe(fixed);
  });

  it("a log that has some notes at each address keeps them all, once", () => {
    const old = make((s) => s.createNote({ target: `${SITE}map/canvas/a` })), own = make((s) => s.createNote({ target: `${HERE}map/canvas/a` }));
    expect(fix([...old, ...own]).map((r) => [r.rev, r.target])).toEqual([...old, ...own].map((r) => [r.rev, `${HERE}map/canvas/a`]));
  });

  it("a copy that still has the old addresses brings neither them nor a second note", () => {
    const old = make((s) => s.editNote(s.createNote({ target: `${SITE}map/canvas/a` }), { body: say("two") }));
    expect(mergeLogs(fix(old), old)).toEqual(fix(old));
    expect(fix([...mergeLogs(old, fix(old))])).toEqual(fix(old)); // the other way round, and what a join of two libraries does
  });
});
