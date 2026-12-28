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
import { sessionFor } from "./session-for.js";

// Vitest resolves the bare `svelte` import to its server build, which cannot mount. The compiled
// components already run on the client runtime, so this points the public entry at the same one.
vi.mock("svelte", () => vi.importActual("../../node_modules/svelte/src/index-client.js"));
// The image canvas needs a real layout. The list and its chips are outside it.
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
  session: sessionFor({ rec: [NOTE] }),
  ...finder,
});
const player = (finder: Finder) => show(MediaPlayer, { slug: "x", object: RECORDING, annotations: [NOTE], session: sessionFor({ rec: [NOTE] }), ...finder });
const reader = (finder: Finder) => show(Reader, {
  slug: "an-exhibit",
  object: { id: asObjectId("img"), source: "image.jpg", label: "An image" },
  canvasId: "c1",
  session: sessionFor({ img: [NOTE] }),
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
    click(".choice button:last-child");
    click(".note-row");
    click(".open-note .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });

  it("on a recording by itself", () => {
    const onopenfinder = vi.fn();
    player({ onopenfinder });
    click(".note-row");
    click(".open-note .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });

  it("on an image", () => {
    const onopenfinder = vi.fn();
    reader({ onopenfinder });
    click(".open-note .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });
});

describe("a host with no finder shows no tag chips", () => {
  it("on a recording", () => {
    player({});
    click(".note-row");
    expect(document.querySelector(".open-note")).not.toBeNull();
    expect(chipsIn(".open-note")).toEqual([]);
  });

  it("on a recording inside a narrative, open or not", () => {
    narrative({});
    click(".choice button:last-child");
    click(".note-row");
    expect(document.querySelector(".open-note")).not.toBeNull();
    expect(document.querySelectorAll(".notes-list li")).toHaveLength(1);
    expect(chipsIn("body")).toEqual([]);
  });

  it("on an image, open or not", () => {
    reader({});
    expect(document.querySelector(".open-note")).not.toBeNull();
    expect(document.querySelectorAll(".notes-list li")).toHaveLength(1);
    expect(chipsIn("body")).toEqual([]);
  });
});
