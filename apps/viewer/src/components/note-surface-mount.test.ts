// @vitest-environment happy-dom
//
// The note surface, mounted and clicked: what the list says about an open note, what the sheet carries
// over from the card, and where a cite is a link. Nothing here needs layout. Focus, hit-testing and the
// real finder stay in e2e/note.spec.ts, e2e/note-surface.spec.ts and e2e/av-surface.spec.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import { asObjectId, type W3CAnnotation } from "@render/core";
import MediaPlayer from "./MediaPlayer.svelte";
import NarrativeReader from "./NarrativeReader.svelte";
import Reader from "./Reader.svelte";
import { all, click, hide, one, show } from "./mounted.js";

vi.mock("svelte", () => vi.importActual("../../node_modules/svelte/src/index-client.js"));
vi.mock("@render/svelte/Canvas.svelte", () => ({ default: () => ({}) }));

afterEach(hide);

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

const image = (annotations: W3CAnnotation[], more = {}) =>
  show(Reader, { slug: "an-exhibit", object: { source: "image.jpg", canvasId: "c1", label: "An image" }, annotations, initialSelected: annotations[0]!.id, ...more });

describe("the note list, while a note is open", () => {
  it("marks the open note's position in place of its text, and gives the text back on close", () => {
    image([note("n1", "The first note"), note("n2", "The second note")]);
    const [open, other] = all(".notes-list li > button");
    expect(open!.getAttribute("aria-current")).toBe("true");
    expect(open!.textContent?.trim()).toBe("Note 1 of 2 · Open");
    expect(open!.querySelector(".card-preview")).toBeNull();
    expect(other!.hasAttribute("aria-current")).toBe(false);
    expect(other!.querySelector(".card-preview")?.textContent).toBe("The second note");

    click(".note-pop .close");
    expect(open!.querySelector(".card-preview")?.textContent).toBe("The first note");
    expect(open!.querySelector(".card-open")).toBeNull();
  });
});

describe("the note list, while a reading is chosen", () => {
  const readings = [{ id: "cipher", name: "Cipher reading" }, { id: "hoax", name: "Hoax reading" }];
  const general = [note("g1", "The first general note"), note("g2", "The second general note")];
  const own = { ...note("c1", "What the cipher reading says"), "archie:reading": "cipher" } as W3CAnnotation;
  // The order the reading session hands over: general notes, then the chosen reading's.
  const both = [...general, own];
  const entries = () => all(".notes-list li > button").map((b) => b.textContent?.trim());
  const listNames = () => all(".notes-list").map((l) =>
    l.getAttribute("aria-label") ?? document.getElementById(l.getAttribute("aria-labelledby") ?? "")?.textContent);

  it("starts with that reading's notes, and names both groups", () => {
    image(both, { readings, activeReading: "cipher", initialSelected: null });
    expect(entries()).toEqual(["What the cipher reading says", "The first general note", "The second general note"]);
    expect(listNames()).toEqual(["Cipher reading", "General notes"]);
  });

  it("counts an open note's position in the order shown", () => {
    image(both, { readings, activeReading: "cipher", initialSelected: "g1" });
    expect(entries()).toEqual(["What the cipher reading says", "Note 2 of 3 · Open", "The second general note"]);
  });

  it("does the same beside a narrative", () => {
    show(NarrativeReader, {
      objects: [{ id: asObjectId("o1"), label: "An image", source: "image.jpg" }],
      sections: [{ id: "s1", title: "Look", objectId: asObjectId("o1"), prose: "" }],
      canvasIdOf: (id: string) => id,
      annotationsOf: () => both,
      readingCountOf: () => () => 1,
      readings,
      activeReading: "cipher",
    });
    click(".pane-toggle button:last-child");
    expect(entries()[0]).toBe("What the cipher reading says");
    expect(listNames()).toEqual(["Cipher reading", "General notes"]);
  });

  it.each([
    ["the reading has no notes here", general, "hoax"],
    ["there are no general notes here", [own], "cipher"],
    ["no reading is chosen", general, null],
  ])("is one list with no group names when %s", (_, annotations, activeReading) => {
    image(annotations, { readings, activeReading, initialSelected: null });
    expect(listNames()).toEqual(["Notes on this item"]);
    expect(all(".group-name")).toHaveLength(0);
  });
});

describe("Previous and Next on the open note", () => {
  const readings = [{ id: "cipher", name: "Cipher reading" }];
  const own = { ...note("c1", "What the cipher reading says"), "archie:reading": "cipher" } as W3CAnnotation;
  const notes = [note("g1", "The first general note"), note("g2", "The second general note"), own];
  const steps = () => all(".note-pop .cn-step");
  const card = () => [one(".note-pop .cn-pos").textContent, one(".note-pop .note-body").textContent?.trim()];

  it("follow the order of the list, say what they lead to, and keep the focus at the end", () => {
    image(notes, { readings, activeReading: "cipher", initialSelected: "c1" });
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

describe("a tag in the reading sheet", () => {
  it("is the same tag the card shows, and swaps the sheet for the finder", () => {
    const onopenfinder = vi.fn();
    image([note("n1", "A tagged note", ["cipher", "herbal"])], { onopenfinder });
    const onCard = all(".note-pop .tag-btn").map((t) => t.textContent);
    expect(onCard).toEqual(["#cipher", "#herbal"]);

    click(".note-pop .expand");
    expect(all(".sheet .tag-btn").map((t) => t.textContent)).toEqual(onCard);

    click(".sheet .tag-btn");
    // Two dialogs that both claim to be modal is a false statement to a screen reader, so the sheet goes.
    expect(document.querySelector(".sheet")).toBeNull();
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });
});

describe("a cite in a note on a recording", () => {
  it("is a link in the card and plain words in the transcript and the time map", () => {
    show(MediaPlayer, {
      object: { label: "A recording", source: "rec.webm", mediaType: "video", duration: 10 },
      annotations: [note("n1", "The voice enters. [Read the manuscript](https://example.org/viewer/#/voynich-reading)", [], "t=1,4")],
    });
    const mark = one(".tl-mark");
    for (const text of [one(".cues .line").textContent, mark.title, mark.getAttribute("aria-label")]) {
      expect(text).toContain("Read the manuscript");
      expect(text).not.toContain("](");
      expect(text).not.toContain("https:");
    }

    click(".cues button");
    const link = one(".note-pop .note-body a[href]");
    expect(link.textContent).toContain("Read the manuscript");
    expect(link.getAttribute("href")).toMatch(/voynich-reading$/);
  });
});
