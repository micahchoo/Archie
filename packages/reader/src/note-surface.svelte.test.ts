// The open note's state (note-surface.svelte.ts), without a component: open and close, the lightbox, the finder,
// the change of item, and what each host gives.
//
// The `.svelte.test.ts` extension is load-bearing: `$state` here needs the Svelte compiler (the
// svelte plugin in vitest.config.ts, studio's library-meta.svelte.ts precedent).
import { describe, it, expect } from "vitest";
import { createNoteSurface, type NoteSurfaceDeps } from "./note-surface.svelte.js";
import type { W3CAnnotation } from "@render/core";

const ann = (id: string, comment: string, tags: string[] = []): W3CAnnotation => ({
  id,
  type: "Annotation",
  motivation: "commenting",
  target: "",
  body: [
    { type: "TextualBody", purpose: "commenting", value: comment },
    ...tags.map((value) => ({ type: "TextualBody" as const, purpose: "tagging" as const, value })),
  ],
});

const TEXT_NOTE = ann("n1", "a **prose** note", ["cipher"]);
const MEDIA_NOTE = ann("n2", "![figure](https://example.com/fig.jpg)");

function make(over: Partial<NoteSurfaceDeps> = {}) {
  // A $state array so the derived `current` re-computes when the host's note list changes — the
  // same reactivity a host's `annotations` prop closure provides.
  let notes = $state<W3CAnnotation[]>([TEXT_NOTE, MEDIA_NOTE]);
  let eyebrow = $state("The object");
  const deps: NoteSurfaceDeps = {
    annotations: () => notes,
    textOf: (a) => {
      const b = Array.isArray(a.body) ? a.body[0] : a.body;
      return (b as { value?: string } | undefined)?.value ?? "";
    },
    eyebrow: () => eyebrow,
    ...over,
  };
  return { surface: createNoteSurface(deps), setNotes: (n: W3CAnnotation[]) => (notes = n), setEyebrow: (e: string) => (eyebrow = e) };
}

describe("selection", () => {
  it("open() selects the note and derives the current note from the host's list", () => {
    const { surface } = make();
    expect(surface.selected).toBeNull();
    expect(surface.current).toBeNull();
    surface.open("n1");
    expect(surface.selected).toBe("n1");
    expect(surface.current?.id).toBe("n1");
    expect(surface.wordsOf(surface.current!).text).toContain("**prose**");
  });

  it("close() clears the selection", () => {
    const { surface } = make();
    surface.open("n1");
    surface.close();
    expect(surface.selected).toBeNull();
    expect(surface.current).toBeNull();
  });

  it("seeds from initialSelected (the deep-link contract)", () => {
    const { surface } = make({ initialSelected: "n1" });
    expect(surface.selected).toBe("n1");
    expect(surface.current?.id).toBe("n1");
  });

  it("open() applies the host's canvas-binding callback (AV seek)", () => {
    const calls: string[] = [];
    const { surface } = make({ onSelect: (id) => calls.push(id) });
    surface.open("n1");
    expect(calls).toEqual(["n1"]);
  });

  it("current tracks the host's annotations list changing (object/reading change)", () => {
    const { surface, setNotes } = make();
    surface.open("n1");
    setNotes([ann("n9", "replacement object's note")]);
    expect(surface.current).toBeNull(); // n1 no longer exists on the new object
    surface.open("n9");
    expect(surface.current?.id).toBe("n9");
  });
});

describe("the lightbox", () => {
  it("opens via a media tile at the clicked index", () => {
    const { surface } = make();
    surface.open("n2");
    surface.media(MEDIA_NOTE, 0);
    // The whole body IS a media embed, so splitNoteMedia yields the figure with empty prose — the
    // lightbox gets the note's full content regardless.
    expect(surface.lightbox?.index).toBe(0);
    expect(surface.lightbox?.media.length).toBeGreaterThan(0);
  });

  it("closes via closeLightbox", () => {
    const { surface } = make();
    surface.open("n1");
    surface.media(TEXT_NOTE, 0);
    surface.closeLightbox();
    expect(surface.lightbox).toBeNull();
    expect(surface.selected).toBe("n1"); // closing the lightbox is not dismissing the note
  });
});

describe("the name of who wrote a note", () => {
  const named = (creator: unknown) => make().surface.wordsOf({ ...TEXT_NOTE, creator } as W3CAnnotation).editor;
  it("is the one that was given for it, and never an address or nothing", () => {
    expect(named({ type: "Person", name: "Ada Lovelace" })).toBe("Ada Lovelace");
    for (const none of [undefined, "https://example.org/people/1", { type: "Person" }, { type: "Person", name: " " }]) expect(named(none)).toBeNull();
  });
});

describe("what the name of a note says", () => {
  const by = (more: object) => { const { writer, editor } = make().surface.wordsOf({ ...TEXT_NOTE, creator: { type: "Person", name: "Ben" }, ...more } as W3CAnnotation); return [writer, editor]; };
  const first = (created?: string, modified?: string) => by({ created, modified })[0] === "Ben";
  it("is who wrote it only while nobody has changed it", () => {
    expect(first("2026-01-01T00:00:00Z", "2026-01-01T00:00:00Z")).toBe(true);
    expect(first("2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z")).toBe(false);
    expect(first(undefined, "2026-02-01T00:00:00Z")).toBe(false);
    expect(first()).toBe(false);
  });
  it("is both people when the site says who began it", () => {
    const times = { created: "2026-01-01T00:00:00Z", modified: "2026-02-01T00:00:00Z" };
    expect(by({ ...times, "archie:writer": "Anna" })).toEqual(["Anna", "Ben"]);
    expect(by({ ...times, "archie:writer": "Ben" })).toEqual(["Ben", "Ben"]);
  });
});

describe("two notes that are compared", () => {
  it("count and step as one, whichever of the two was chosen", () => {
    const [a, b, c] = ["a", "b", "c"].map((id) => ann(id, id)) as [W3CAnnotation, W3CAnnotation, W3CAnnotation];
    const { surface, setNotes } = make({ listed: () => [[a, b], [c]] });
    setNotes([a, b, c]);
    surface.open("b");
    expect(surface.place).toEqual({ index: 0, total: 3, prevLabel: undefined, nextLabel: "c" });
    surface.step(1);
    expect(surface.selected).toBe("c");
    expect(surface.place).toEqual({ index: 2, total: 3, prevLabel: "a", nextLabel: undefined });
    surface.step(-1);
    expect(surface.selected).toBe("a");
  });
});

describe("the finder route", () => {
  it("opens the finder and leaves the note open", () => {
    const tags: string[] = [];
    const { surface } = make({ onopenfinder: (t) => tags.push(t) });
    surface.open("n1");
    surface.openFinder("cipher");
    expect(tags).toEqual(["cipher"]);
    expect(surface.selected).toBe("n1");
  });

  it("renders NO tags when the host wires no finder (MediaPlayer's gating, made universal)", () => {
    const { surface } = make(); // no onopenfinder dep
    surface.open("n1");
    expect(surface.wordsOf(surface.current!).tags).toEqual([]);
  });

  it("renders tags only when the finder is wired — a dead tag button is worse than none", () => {
    const { surface } = make({ onopenfinder: () => {} });
    surface.open("n1");
    expect(surface.wordsOf(surface.current!).tags.length).toBeGreaterThan(0);
  });
});

describe("the eyebrow", () => {
  it("is derived LIVE from the host's label (the narrative's 'Section · object')", () => {
    const { surface, setEyebrow } = make();
    surface.open("n1");
    expect(surface.eyebrow).toBe("The object");
    setEyebrow("Section 3 · The object");
    expect(surface.eyebrow).toBe("Section 3 · The object");
  });
});

describe("reset — the item or the section changed", () => {
  it("closes the note and the lightbox", () => {
    const { surface } = make();
    surface.open("n1");
    surface.media(TEXT_NOTE, 0);
    expect(surface.lightbox).not.toBeNull();
    surface.reset();
    expect(surface.selected).toBeNull();
    expect(surface.lightbox).toBeNull();
  });
});
