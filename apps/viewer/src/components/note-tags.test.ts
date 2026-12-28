// @vitest-environment happy-dom
//
// A tag chip opens the finder. These tests mount the real reading hosts, because the defect sat between
// components: NarrativeReader mounted MediaPlayer without `onopenfinder`, and the hosts hid that from
// the note surface behind a closure that always existed, so the chips rendered and did nothing.
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { asObjectId, type AObject, type Section, type W3CAnnotation } from "@render/core";
import MediaPlayer from "./MediaPlayer.svelte";
import NarrativeReader from "./NarrativeReader.svelte";
import Reader from "./Reader.svelte";

// Vitest resolves the bare `svelte` import to its server build, which cannot mount. The compiled
// components already run on the client runtime, so this points the public entry at the same one.
vi.mock("svelte", () => vi.importActual("../../node_modules/svelte/src/index-client.js"));
// The image canvas needs WebGL. The note card, the list and their chips are outside it.
vi.mock("@render/svelte/Canvas.svelte", () => ({ default: () => ({}) }));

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
const narrative = (finder: Finder) => mount(NarrativeReader, {
  target: document.body,
  props: {
    objects: [RECORDING],
    sections: [SECTION],
    canvasIdOf: (id: string) => id,
    annotationsOf: () => [NOTE],
    readingCountOf: () => () => 1,
    ...finder,
  },
});
const player = (finder: Finder) => mount(MediaPlayer, {
  target: document.body,
  props: { object: RECORDING, annotations: [NOTE], ...finder },
});
const reader = (finder: Finder) => mount(Reader, {
  target: document.body,
  props: {
    slug: "an-exhibit",
    object: { source: "image.jpg", canvasId: "c1", label: "An image" },
    annotations: [NOTE],
    initialSelected: NOTE.id,
    ...finder,
  },
});

let app: Record<string, unknown> | undefined;
function show(host: (finder: Finder) => Record<string, unknown>, finder: Finder) {
  app = host(finder);
  flushSync();
}
function click(selector: string) {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  el.click();
  flushSync();
}
const chipsIn = (selector: string) =>
  Array.from(document.querySelectorAll(`${selector} button`), (b) => b.textContent).filter((t) => t?.startsWith("#"));

afterEach(async () => {
  if (app) await unmount(app);
  app = undefined;
  document.body.innerHTML = "";
});

describe("a tag chip on an open note opens the finder", () => {
  it("on a recording inside a narrative", () => {
    const onopenfinder = vi.fn();
    show(narrative, { onopenfinder });
    click(".cues button");
    click(".note-pop .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });

  it("on a recording by itself", () => {
    const onopenfinder = vi.fn();
    show(player, { onopenfinder });
    click(".cues button");
    click(".note-pop .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });

  it("on an image", () => {
    const onopenfinder = vi.fn();
    show(reader, { onopenfinder });
    click(".note-pop .tag-btn");
    expect(onopenfinder).toHaveBeenCalledExactlyOnceWith("cipher");
  });
});

describe("a host with no finder shows no tag chips", () => {
  it("on a recording", () => {
    show(player, {});
    click(".cues button");
    expect(document.querySelector(".note-pop")).not.toBeNull();
    expect(chipsIn(".note-pop")).toEqual([]);
  });

  it("on a recording inside a narrative, in the card and in the note list", () => {
    show(narrative, {});
    click(".cues button");
    click(".pane-toggle button:last-child");
    expect(document.querySelector(".note-pop")).not.toBeNull();
    expect(document.querySelectorAll(".notes-list li")).toHaveLength(1);
    expect(chipsIn("body")).toEqual([]);
  });

  it("on an image, in the card and in the note list", () => {
    show(reader, {});
    expect(document.querySelector(".note-pop")).not.toBeNull();
    expect(document.querySelectorAll("aside li")).toHaveLength(1);
    expect(chipsIn("body")).toEqual([]);
  });
});
