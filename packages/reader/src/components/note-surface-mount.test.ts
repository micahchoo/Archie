// @vitest-environment happy-dom
//
// The note surface, mounted and clicked: what the list says about an open note, the way from note to note,
// and where a cite is a link. Nothing here needs layout. Focus, hit-testing and the
// real finder stay in e2e/note.spec.ts, e2e/note-surface.spec.ts and e2e/av-surface.spec.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { asObjectId, type AObject, type Reading, type W3CAnnotation } from "@render/core";
import MediaPlayer from "./MediaPlayer.svelte";
import NarrativeReader from "./NarrativeReader.svelte";
import Reader from "./Reader.svelte";
import { all, click, hide, one, show } from "./mounted.js";
import { sessionFor } from "./session-for.js";

vi.mock("svelte", () => vi.importActual("../../node_modules/svelte/src/index-client.js"));
vi.mock("@render/svelte/ReadCanvas.svelte", () => ({ default: () => ({}) }));

afterEach(hide);

/** What each row says: its number, then its words. */
const entries = () => all(".note-row").map((b) => [...b.children].map((c) => c.textContent!.trim()).join(" "));

const note = (id: string, value: string, tags: string[] = [], fragment = "xywh=1,2,3,4"): W3CAnnotation => ({
  id,
  type: "Annotation",
  motivation: "commenting",
  target: {
    source: "https://example.org/canvas/c1",
    selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value: fragment },
  },
  body: [
    { type: "TextualBody", purpose: "commenting", value },
    ...tags.map((t) => ({ type: "TextualBody" as const, purpose: "tagging" as const, value: t })),
  ],
});

const image = (annotations: W3CAnnotation[], { active = null, readings = [], ...more }: { active?: string | null; readings?: Reading[]; initialSelected?: string | null; onopenfinder?: (tag: string) => void } = {}) =>
  show(Reader, {
    slug: "an-exhibit", object: { id: asObjectId("o1"), source: "image.jpg", label: "An image" }, canvasId: "c1", annotations,
    session: sessionFor({ o1: annotations }, readings, active), readings, initialSelected: annotations[0]!.id, ...more,
  });

describe("the note list, while a note is open", () => {
  it("shows the whole note in its row, and its first words again on close", () => {
    image([note("n1", "The first note"), note("n2", "The second note")]);
    const [open, other] = all(".note-row");
    expect(open!.getAttribute("aria-expanded")).toBe("true");
    expect(entries()).toEqual(["1 Note 1 of 2 Close", "2 The second note"]);
    expect(one(".notes-list li:first-child .note-body").textContent?.trim()).toBe("The first note");
    expect(other!.getAttribute("aria-expanded")).toBe("false");

    click(open!);
    expect(entries()).toEqual(["1 The first note", "2 The second note"]);
    expect(document.querySelector(".open-note")).toBeNull();
  });
});

describe("the note list of a map", () => {
  it("says why a note has no mark when its place is in percent", async () => {
    const notes = [note("n1", "At a place"), note("n2", "In percent", [], "xywh=percent:10,10,20,20"), note("n3", "On all of it", [], "xywh=percent:0,0,100,100")];
    const on = (tileSource: Pick<AObject, "tileSource">) => show(Reader, {
      slug: "an-exhibit", object: { id: asObjectId("o1"), source: "tiles", label: "An item", ...tileSource }, canvasId: "c1", annotations: notes, session: sessionFor({ o1: notes }),
    });
    const lost = () => all(".notes-list li").map((li) => /No mark on the map/.test(li.textContent!));
    on({ tileSource: { kind: "xyz", template: "https://tiles.example/{z}/{x}/{y}.png", maxZoom: 6 } });
    expect(lost()).toEqual([false, true, false]);
    await hide();
    on({});
    expect(lost()).toEqual([false, false, false]);
  });
});

describe("the note list, while a reading is chosen", () => {
  const readings = [{ id: "cipher", name: "Cipher reading" }, { id: "hoax", name: "Hoax reading" }];
  const general = [note("g1", "The first general note"), note("g2", "The second general note")];
  const own = { ...note("c1", "What the cipher reading says"), "archie:reading": "cipher" } as W3CAnnotation;
  // The order the reading session hands over: general notes, then the chosen reading's.
  const both = [...general, own];
  const listNames = () => all(".notes-list").map((l) =>
    l.getAttribute("aria-label") ?? document.getElementById(l.getAttribute("aria-labelledby") ?? "")?.textContent);

  it("starts with that reading's notes, and names both groups", () => {
    image(both, { readings, active: "cipher", initialSelected: null });
    expect(entries()).toEqual(["1 What the cipher reading says", "2 The first general note", "3 The second general note"]);
    expect(listNames()).toEqual(["Cipher reading", "General notes"]);
  });

  it("counts an open note's position in the order shown", () => {
    image(both, { readings, active: "cipher", initialSelected: "g1" });
    expect(entries()).toEqual(["1 What the cipher reading says", "2 Note 2 of 3 Close", "3 The second general note"]);
  });

  it("does the same beside a narrative", () => {
    show(NarrativeReader, {
      objects: [{ id: asObjectId("o1"), label: "An image", source: "image.jpg" }],
      sections: [{ id: "s1", title: "Look", objectId: asObjectId("o1"), prose: "" }],
      session: sessionFor({ o1: both }, readings, "cipher"),
      readings,
    });
    click(".choice button:last-child");
    expect(entries()[0]).toBe("1 What the cipher reading says");
    expect(listNames()).toEqual(["Cipher reading", "General notes"]);
  });

  it.each([
    ["the reading has no notes here", general, "hoax"],
    ["there are no general notes here", [own], "cipher"],
    ["no reading is chosen", general, null],
  ])("is one list with no group names when %s", (_, annotations, activeReading) => {
    image(annotations, { readings, active: activeReading, initialSelected: null });
    expect(listNames()).toEqual(["Notes on this item"]);
    expect(all(".panel h3")).toHaveLength(0);
  });
});

describe("Previous and Next on the open note", () => {
  const readings = [{ id: "cipher", name: "Cipher reading" }];
  const own = { ...note("c1", "What the cipher reading says"), "archie:reading": "cipher" } as W3CAnnotation;
  const notes = [note("g1", "The first general note"), note("g2", "The second general note"), own];
  const steps = () => all(".notes-head .cn-step");
  const card = () => [one(".notes-head .cn-pos").textContent, one(".open-note .note-body").textContent?.trim()];

  it("follow the order of the list, say what they lead to, and keep the focus at the end", () => {
    image(notes, { readings, active: "cipher", initialSelected: "c1" });
    expect(card()).toEqual(["Note 1 of 3", "What the cipher reading says"]);
    expect(steps()[0]!.getAttribute("aria-disabled")).toBe("true");
    expect(steps()[1]!.getAttribute("aria-label")).toBe("Next note: The first general note");
    steps()[1]!.focus();
    click(steps()[1]!);
    expect(card()).toEqual(["Note 2 of 3", "The first general note"]);
    click(steps()[1]!);
    click(steps()[1]!); // the end: nothing to go to
    expect(card()).toEqual(["Note 3 of 3", "The second general note"]);
    expect(document.activeElement).toBe(steps()[1]);
    click(steps()[0]!);
    expect(card()[0]).toBe("Note 2 of 3");
  });

  it("are absent on the only note", () => {
    image([note("n1", "The only note")]);
    expect(steps()).toHaveLength(0);
  });
});

describe("the player of a recording", () => {
  it.each(["video", "sound"] as const)("has the name of the recording: %s", (mediaType) => {
    show(MediaPlayer, { slug: "an-exhibit", object: { id: asObjectId("rec"), label: "A talk", source: "rec.webm", mediaType, duration: 10 }, annotations: [], session: sessionFor({ rec: [] }) });
    expect(one("video, audio").getAttribute("aria-label")).toBe("A talk");
  });
});

describe("the marks of a recording", () => {
  it("have the numbers of the list, on the strip and on the film", () => {
    const notes = [note("late", "Late", [], "t=6,8"), note("boxed", "In the picture", [], "t=0,4&xywh=percent:10,10,20,20"), note("all", "On all of it", [], "")];
    show(MediaPlayer, {
      slug: "an-exhibit", object: { id: asObjectId("rec"), label: "A film", source: "rec.webm", mediaType: "video", duration: 10 }, annotations: notes, session: sessionFor({ rec: notes }),
    });
    expect(all(".note-row").map((r) => r.querySelector(".note-mark")!.textContent)).toEqual(["1", "2", "3"]);
    expect(all(".tl-mark").map((m) => [m.textContent, m.getAttribute("aria-label")])).toEqual([["2", "Note at 0:00: In the picture"], ["3", "Note at 0:06: Late"]]);
    expect(all(".box-number").map((b) => b.textContent)).toEqual(["2"]);
  });
});

describe("a cite in a note on a recording", () => {
  it("is a link in the open note and plain words in the list and the time map", () => {
    const annotations = [note("n1", "The voice enters. [Read the manuscript](https://example.org/viewer/#/voynich-reading)", [], "t=1,4")];
    show(MediaPlayer, {
      slug: "x", session: sessionFor({ rec: annotations }), annotations,
      object: { id: asObjectId("rec"), label: "A recording", source: "rec.webm", mediaType: "video", duration: 10 },
    });
    const mark = one(".tl-mark");
    for (const text of [one(".note-row .words").textContent, mark.title, mark.getAttribute("aria-label")]) {
      expect(text).toContain("Read the manuscript");
      expect(text).not.toContain("](");
      expect(text).not.toContain("https:");
    }

    click(".note-row");
    const link = one(".open-note .note-body a[href]");
    expect(link.textContent).toContain("Read the manuscript");
    expect(link.getAttribute("href")).toMatch(/voynich-reading$/);
  });
});
