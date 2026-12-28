// The editor view-model (Archie P8): pins the numbers of the marks (built from a real
// AnnotationSession + the same store factories App composes). Everything else in the model is a
// projection of the session/log the App-level tests already drive, so this file stays small.
import { describe, it, expect } from "vitest";
import { AnnotationSession, asClientId } from "@render/core";
import { createEditorModel } from "./editor-model.svelte.js";
import { createViewState } from "./view-state.svelte.js";
import { createReadingState } from "./reading-state.svelte.js";
import { createStructureSession } from "./structure-session.svelte.js";
import type { ExhibitMeta } from "./store.js";

const BASE_URL = "https://archie.test/lib/";
const SLUG = "ex";
const CANVAS = `${BASE_URL}${SLUG}/canvas/o1`;

// The W3C target → source IRI read (App owns the same helper; the model takes it as a dep).
const srcOf = (t: unknown): string | undefined => {
  if (typeof t === "string") return t;
  if (t && typeof t === "object" && "source" in t) {
    const s = t.source;
    return typeof s === "string" ? s : undefined;
  }
  return undefined;
};

const exhibit = (): ExhibitMeta => ({
  id: "ex1",
  slug: SLUG,
  title: "Ex",
  objects: [{ id: "o1", source: "https://img/a.jpg", label: "O", width: 200, height: 200 }],
});

const region = (x: number, y: number, w = 10, h = 10) => ({
  type: "SpecificResource" as const,
  source: CANVAS,
  selector: { type: "FragmentSelector" as const, value: `xywh=pixel:${x},${y},${w},${h}` },
});
const note = (s: AnnotationSession, x: number, y: number) =>
  s.createNote({ target: region(x, y), body: [{ type: "TextualBody", value: `n@${x},${y}`, purpose: "commenting" }] });

/** The same composition App.svelte performs: real session + view-state + reading-state + structure
 *  (rev-log OFF — the inert path), with a static rev (no log writes in these tests) and no readings. */
function makeModel() {
  const session = new AnnotationSession(asClientId("me"));
  const vs = createViewState({
    exhibits: () => [exhibit()],
    baseUrl: BASE_URL,
    initialSlug: SLUG,
    onObjectSwitch: () => {},
  });
  const rdg = createReadingState();
  const structure = createStructureSession({
    author: () => asClientId("me"),
    openStructDir: async () => null,
    enqueue: async () => true,
    isTemplate: () => false,
    enabled: () => false,
  });
  const model = createEditorModel({
    session: () => session,
    vs,
    rdg,
    structure,
    rev: () => 0,
    currentReadings: () => [],
    isAvCurrent: () => false,
    zoomRatio: () => 1,
    srcOf,
    commentOf: () => "",
    open: (id) => { vs.selected = id; },
  });
  return { session, vs, model };
}

describe("editor-model — the numbers of the notes on the canvas", () => {
  it("numbers the notes in the order of the list, a note on the whole item too", () => {
    const { session, model } = makeModel();
    const ids = [note(session, 0, 0), note(session, 50, 50), session.createNote({ target: CANVAS, body: [{ type: "TextualBody", value: "whole", purpose: "commenting" }] })];
    expect(model.objNotes.map((r) => r.logicalId).sort()).toEqual([...ids].sort());
    expect(model.dotItems.map((d) => [d.id, d.pin?.text])).toEqual(model.objNotes.map((r, i) => [r.logicalId, String(i + 1)]));
  });
});
