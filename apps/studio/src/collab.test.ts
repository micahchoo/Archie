import { describe, it, expect } from "vitest";
import { AnnotationSession, asClientId } from "@render/core";
import { collabBreakdown, openedText } from "./collab.js";

const sel = (x: number) => ({
  type: "SpecificResource" as const,
  source: "https://x.test/lib/canvas/o1",
  selector: { type: "FragmentSelector" as const, conformsTo: "http://www.w3.org/TR/media-frags/", value: `xywh=pixel:${x},0,10,10` },
});
const note = (s: AnnotationSession, x: number) =>
  s.createNote({ target: sel(x), body: [{ type: "TextualBody", value: `n${x}`, purpose: "commenting" }] });

describe("collabBreakdown — who wrote what, on live notes", () => {
  it("splits live notes by editor, deletions dropping out", () => {
    const priya = new AnnotationSession(asClientId("priya"));
    note(priya, 1); note(priya, 2);
    const me = new AnnotationSession(asClientId("me"), priya.entries);
    const mine = note(me, 3);
    const b = collabBreakdown({ ex: me.entries }, asClientId("me"));
    expect(b).toEqual({ others: [{ editor: "priya", count: 2 }], yours: 1 });

    const afterDelete = new AnnotationSession(asClientId("me"), me.entries);
    afterDelete.deleteNote(mine);
    expect(collabBreakdown({ ex: afterDelete.entries }, asClientId("me")).yours).toBe(0);
  });
  it("sums across exhibits", () => {
    const a = new AnnotationSession(asClientId("priya")); note(a, 1);
    const b2 = new AnnotationSession(asClientId("priya")); note(b2, 2); note(b2, 3);
    const b = collabBreakdown({ one: a.entries, two: b2.entries }, asClientId("me"));
    expect(b.others).toEqual([{ editor: "priya", count: 3 }]);
  });
});

describe("openedText — what a library file has that was just opened", () => {
  const items = (n: number) => [{ objects: Array.from({ length: n }) }];
  /** `by`: how many notes each person wrote. */
  const logs = (by: Record<string, number>) => Object.fromEntries(Object.entries(by).map(([who, n]) => {
    const s = new AnnotationSession(asClientId(who));
    for (let i = 0; i < n; i++) note(s, i);
    return [who, s.entries];
  }));
  it.each([
    [{}, "14 items and no notes"],
    [{ anonymous: 1 }, "14 items and 1 note"],
    [{ anonymous: 5, Hilde: 1 }, "14 items and 6 notes, 1 of them by Hilde"],
    [{ Hilde: 2 }, "14 items and 2 notes by Hilde"],
    [{ anonymous: 1, Hilde: 2, Ada: 3 }, "14 items and 6 notes, 3 of them by Ada and 2 by Hilde"],
    [{ A: 5, B: 4, C: 3, D: 2, E: 1 }, "14 items and 15 notes, 5 of them by A, 4 by B, 3 by C and 3 by 2 other people"],
  ])("%j", (by, says) => {
    expect(openedText("Our village.archie.zip", items(14), logs(by as Record<string, number>))).toBe(`Opened “Our village.archie.zip”. It has ${says}.`);
  });
});
