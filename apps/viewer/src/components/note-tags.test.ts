// @vitest-environment happy-dom
//
// A tag chip opens the finder. These tests mount the real reading hosts, because the defect sat between
// components: NarrativeReader mounted MediaPlayer without `onopenfinder`, and the hosts hid that from
// the note surface behind a closure that always existed, so the chips rendered and did nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { asObjectId, type AObject, type Section, type W3CAnnotation } from "@render/core";
import MediaPlayer from "./MediaPlayer.svelte";
import NarrativeReader from "./NarrativeReader.svelte";
import Reader from "./Reader.svelte";
import { click, hide, show } from "./mounted.js";

// Vitest resolves the bare `svelte` import to its server build, which cannot mount. The compiled
// components already run on the client runtime, so this points the public entry at the same one.
vi.mock("svelte", () => vi.importActual("../../node_modules/svelte/src/index-client.js"));
// The image canvas needs a real layout. The note card, the list and their chips are outside it.
vi.mock("@render/svelte/ReadCanvas.svelte", () => ({ default: () => ({}) }));

const NOTE: W3CAnnotation = {
  id: "n1",
  type: "Annotation",
  motivation: "commenting",
  target: {
    source: "https://example.org/canvas/rec",
    selector: { type: "FragmentSelector", conformsTo: "http://www.w3.org/TR/media-frags/", value: "t=1,4" },
  },
  body: [
    { type: "TextualBody", purpose: "commenting", value: "The voice enters" },
    { type: "TextualBody", purpose: "tagging", value: "cipher" },
  ],
};
const RECORDING: AObject = { id: asObjectId("rec"), label: "A recording", source: "rec.webm", mediaType: "video", duration: 10 };
const SECTION: Section = { id: "s1", title: "Listen", objectId: asObjectId("rec"), prose: "" };

type Finder = { onopenfinder?: (tag: string) => void };
const narrative = (finder: Finder) => show(NarrativeReader, {
  objects: [RECORDING],
  sections: [SECTION],
  annotationsOf: () => [NOTE],
  readingCountOf: () => () => 1,
  ...finder,
});
const player = (finder: Finder) => show(MediaPlayer, { object: RECORDING, annotations: [NOTE], ...finder });
const reader = (finder: Finder) => show(Reader, {
  slug: "an-exhibit",
  object: { source: "image.jpg", canvasId: "c1", label: "An image" },
  annotations: [NOTE],
  initialSelected: NOTE.id,
  ...finder,
});

const chipsIn = (selector: string) =>
  Array.from(document.querySelectorAll(`${selector} button`), (b) => b.textContent).filter((t) => t?.startsWith("#"));

afterEach(hide);

describe("a tag chip on an open note opens the finder", () => {
  it("on a recording inside a narrative", () => {
    const onopenfinder = vi.fn();
    narrative({ onopenfinder });
    click(".cues button");
    click(".note-pop .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });

  it("on a recording by itself", () => {
    const onopenfinder = vi.fn();
    player({ onopenfinder });
    click(".cues button");
    click(".note-pop .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });

  it("on an image", () => {
    const onopenfinder = vi.fn();
    reader({ onopenfinder });
    click(".note-pop .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });
});

describe("a host with no finder shows no tag chips", () => {
  it("on a recording", () => {
    player({});
    click(".cues button");
    expect(document.querySelector(".note-pop")).not.toBeNull();
    expect(chipsIn(".note-pop")).toEqual([]);
  });

  it("on a recording inside a narrative, in the card and in the note list", () => {
    narrative({});
    click(".cues button");
    click(".pane-toggle button:last-child");
    expect(document.querySelector(".note-pop")).not.toBeNull();
    expect(document.querySelectorAll(".notes-list li")).toHaveLength(1);
    expect(chipsIn("body")).toEqual([]);
  });

  it("on an image, in the card and in the note list", () => {
    reader({});
    expect(document.querySelector(".note-pop")).not.toBeNull();
    expect(document.querySelectorAll("aside li")).toHaveLength(1);
    expect(chipsIn("body")).toEqual([]);
  });
});
