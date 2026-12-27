// @vitest-environment happy-dom
//
// The note surface, mounted and clicked: what the list says about an open note, what the sheet carries
// over from the card, and where a cite is a link. Nothing here needs layout. Focus, hit-testing and the
// real finder stay in e2e/note.spec.ts, e2e/note-surface.spec.ts and e2e/av-surface.spec.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { W3CAnnotation } from "@render/core";
import MediaPlayer from "./MediaPlayer.svelte";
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
  show(Reader, { object: { source: "image.jpg", canvasId: "c1", label: "An image" }, annotations, initialSelected: annotations[0]!.id, ...more });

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
