// Headless tests for the ONE Reading concept (reading-session.svelte.ts): which notes are shown, and how their marks look.
//
// The `.svelte.test.ts` extension is load-bearing: `$state` here needs the Svelte compiler (the
// svelte plugin in vitest.config.ts, studio's library-meta.svelte.ts precedent).
import { describe, it, expect } from "vitest";
import { createReadingSession, type ReadingSessionData } from "./reading-session.svelte.js";
import type { Reading, W3CAnnotation } from "@render/core";

const R = (id: string, extra: Partial<Reading> = {}): Reading => ({ id, name: id, ...extra });

const ann = (id: string, reading?: string) =>
  ({ id, type: "Annotation", motivation: "commenting", target: "", ...(reading ? { "archie:reading": reading } : {}) }) as W3CAnnotation;

function make() {
  // A $state data holder so the session's derivations track the exhibit filling in on mount.
  let data = $state<ReadingSessionData | null>(null);
  const session = createReadingSession({ data: () => data });
  const load = (d: ReadingSessionData) => (data = d);
  return { session, load };
}

const EXHIBIT: ReadingSessionData = {
  readings: [
    R("cipher", { colour: "#B3562C", prose: "The **full** voice of the cipher reading." }),
    R("hoax", { description: "One line." }),
    R("mute"),
  ],
  objects: [{ id: "o1" }, { id: "o2" }],
  annotationsByObject: {
    o1: [ann("base-1"), ann("base-2")],
    o2: [],
  },
  readingAnnotationsByObject: {
    o1: { cipher: [ann("c-1", "cipher")], hoax: [ann("h-1", "hoax")] },
    o2: { cipher: [ann("c-2", "cipher"), ann("c-3", "cipher")] },
  },
};

describe("an item without general notes", () => {
  const at = (id: string, more: Partial<ReadingSessionData> = {}) => {
    let here = $state(id);
    const data = { ...EXHIBIT, ...more };
    return { session: createReadingSession({ data: () => data, here: () => here }), go: (to: string) => (here = to) };
  };
  const shown = (s: ReturnType<typeof createReadingSession>, id: string) => [s.activeReading, s.annotationsOf(id).length, s.noneHere(id)];

  it("shows the only reading that has notes there, and the next item starts with its general notes", () => {
    const { session, go } = at("o2");
    expect([shown(session, "o2"), session.isChosen]).toEqual([["cipher", 2, "No notes on this item in this reading"], false]);
    go("o1");
    expect(session.activeReading).toBeNull();
  });
  it("prefers none of two readings, and says that the general notes are what is not there", () => {
    const { session } = at("o1", { annotationsByObject: { o1: [], o2: [] } });
    expect(shown(session, "o1")).toEqual([null, 0, "No general notes on this item"]);
    session.activeReading = "mute";
    expect(session.noneHere("o1")).toBe("No notes on this item in this reading");
  });
  it("keeps what the visitor chose, also the general notes", () => {
    const { session } = at("o2");
    session.activeReading = null;
    expect([session.activeReading, session.isChosen]).toEqual([null, true]);
  });
  it("says nothing special of an item that has no notes at all", () => {
    const { session } = at("o2", { readingAnnotationsByObject: {} });
    expect(shown(session, "o2")).toEqual([null, 0, null]);
  });
});

describe("the reading projections", () => {
  it("annotationsOf returns the base page by default; overlays the active reading on top (Q16)", () => {
    const { session, load } = make();
    load(EXHIBIT);
    expect(session.annotationsOf("o1").map((a) => a.id)).toEqual(["base-1", "base-2"]);
    session.activeReading = "cipher";
    expect(session.annotationsOf("o1").map((a) => a.id)).toEqual(["base-1", "base-2", "c-1"]);
    session.activeReading = null;
    expect(session.annotationsOf("o1").map((a) => a.id)).toEqual(["base-1", "base-2"]);
  });

  it("noteCountOf counts the notes of every reading, whichever is chosen, and each note once", () => {
    const { session, load } = make();
    load({ ...EXHIBIT, readingAnnotationsByObject: { ...EXHIBIT.readingAnnotationsByObject, o1: { cipher: [ann("c-1", "cipher"), ann("base-1")] } } });
    expect(session.noteCountOf("o2")).toBe(2); // its notes are in a reading only
    expect(session.noteCountOf("o1")).toBe(3);
    session.activeReading = "hoax";
    expect(session.noteCountOf("o2")).toBe(2);
    expect(session.noteCountOf("not-here")).toBe(0);
  });

  it("readingCountOf counts per object, attachment not activity (id=null → base)", () => {
    const { session, load } = make();
    load(EXHIBIT);
    const countO1 = session.readingCountOf("o1");
    expect(countO1(null)).toBe(2);
    expect(countO1("cipher")).toBe(1);
    expect(countO1("hoax")).toBe(1);
    expect(countO1("mute")).toBe(0);
    expect(session.readingCountOf("o2")("cipher")).toBe(2);
  });

  it("readingColourById maps each reading note to its reading's colour", () => {
    const { session, load } = make();
    load(EXHIBIT);
    expect(session.readingColourById("o1")).toMatchObject({ "c-1": "#B3562C" });
    expect(session.readingColourById("o2")).toEqual({ "c-2": "#B3562C", "c-3": "#B3562C" });
    expect(session.readingColourById("o1")["base-1"]).toBeUndefined(); // base notes never take a hue
  });
});

describe("two readings side by side", () => {
  const open = () => {
    const { session, load } = make();
    load(EXHIBIT);
    session.activeReading = "cipher";
    session.comparedReading = "hoax";
    return session;
  };
  const ids = (session: ReturnType<typeof open>) => session.annotationsOf("o1").map((a) => a.id);

  it("shows the notes of both, each mark with a number and the shape of its reading", () => {
    const session = open();
    expect(ids(session)).toEqual(["base-1", "base-2", "c-1", "h-1"]);
    const pinOf = (id: string) => session.readingStyleOf("o1")(id)?.pin;
    // The numbers are those of the list: the chosen readings first, then the general notes.
    expect(["c-1", "h-1", "base-1", "base-2"].map((id) => pinOf(id)?.text)).toEqual(["1", "2", "3", "4"]);
    expect(new Set(["c-1", "h-1", "base-1"].map((id) => pinOf(id)?.shape)).size).toBe(3);
  });

  it("ends when another reading is chosen, and never compares a reading with itself", () => {
    const session = open();
    session.activeReading = "hoax";
    expect(session.comparedReading).toBeNull();
    session.comparedReading = "hoax";
    expect(session.comparedReading).toBeNull();
    session.activeReading = null;
    expect(ids(session)).toEqual(["base-1", "base-2"]);
  });
});

describe("style minting", () => {
  it("readingStyleOf colours a reading note by its layer and keeps the base green default", () => {
    const { session, load } = make();
    load(EXHIBIT);
    session.activeReading = "cipher";
    const style = session.readingStyleOf("o1");
    const readingStyle = style("c-1");
    expect(readingStyle).toBeDefined();
    // The marker's colour comes from the reading's own hue (the stroke is the identity channel).
    expect(JSON.stringify(readingStyle)).toContain("#B3562C");
    const baseStyle = style("base-1");
    expect(JSON.stringify(baseStyle)).toContain("#3A8C5D"); // the emerald base mark (--accent)
  });

  it("folds the hover solo into the minted style — the read that re-mints identity (Canvas re-applies)", () => {
    // The minted CLOSURE identity re-mints on every call (each `styleOf={readingStyleOf(o)}`
    // template read creates one — same as the original ExhibitView code, and why the template
    // expression depends on `hoverNote`). What is a contract is the STYLE OUTPUT: hovering a note
    // adds the highlighted channel to that note's mark.
    const { session, load } = make();
    load(EXHIBIT);
    session.activeReading = "cipher";
    const before = session.readingStyleOf("o1")("c-1");
    // Resting weight: stroke 0.95 / width 2 (readingMarkerStyle's authored numbers), and no colour over the picture.
    expect(before).toMatchObject({ fillOpacity: 0, strokeOpacity: 0.95, strokeWidth: 2 });
    session.hoverNote = "c-1";
    const after = session.readingStyleOf("o1")("c-1");
    // The hovered mark is momentarily the brightest thing: stroke 1.0 / width 3, with a very light fill.
    expect(after).toMatchObject({ fillOpacity: 0.08, strokeOpacity: 1, strokeWidth: 3 });
  });

  it("frameFor picks a selectorless (bare-IRI, ADR-0018) whole-object note as THE frame", () => {
    const data: ReadingSessionData = {
      readings: [],
      objects: [{ id: "o1" }],
      annotationsByObject: {
        o1: [ann("whole-object"), ann("region")],
      },
      readingAnnotationsByObject: {},
    };
    const { session, load } = make();
    load(data);
    // `ann` has a bare-string target (no selector) → isWholeObjectFor(null) is true by construction.
    const frame = session.frameFor("o1", 1000, 800);
    expect(frame?.markId).toBe("whole-object");
  });
});
