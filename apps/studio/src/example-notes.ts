// The notes that the bundled examples come with, as the per-slug AnnotationSession seed factories. Loaded when an example
// opens (seededFor in seed-data.ts): they are more text than all the rest of the first load needs from the examples.
// No component scope, no runes — the factories take the `author` ClientId explicitly so a caller wires the live
// identity. The SHARED authored content comes from the Viewer's fixtures (single source of truth, §A).
import { AnnotationSession, type W3CBody, type ClientId, timeFragmentValue, fragmentSelector, canvasIdFor } from "@render/core";
import { atlasNotes } from "../../viewer/fixtures/atlas-notes.js";
import { geoNotes } from "../../viewer/fixtures/geo.js";
import { samplerVideoNotes, samplerAudioNotes, samplerMediaNotes } from "../../viewer/fixtures/sampler.js";
import { voynichNotes, voynichReadingNotes, voynichAvNotes, voynichWholeObjectNotes, voynichPolygonNotes, voynichMediaNotes, polygonSelectorValue } from "../../viewer/fixtures/voynich-notes.js";
import { BASE, rectSel } from "./seed-data.js";

/** Temporal selector (AV notes) — the time analogue of rectSel; one source of truth for `t=` is core. */
const timeSel = (canvas: string, start: number, end: number) => ({
  type: "SpecificResource" as const, source: canvas,
  selector: fragmentSelector(timeFragmentValue(start, end)),
});
/** Polygon selector (Archie-f4fb) — the non-rectangular analogue of rectSel. Core exports no
 *  SvgSelector constructor to match `fragmentSelector`, so the markup is minted by the SHARED fixture
 *  (`polygonSelectorValue`), which is what keeps this seed and the Viewer's bake byte-identical. */
const polySel = (canvas: string, points: string) => ({
  type: "SpecificResource" as const, source: canvas,
  selector: { type: "SvgSelector" as const, value: polygonSelectorValue(points) },
});

// Seed a default exhibit's notes so it isn't empty on first run (pre-OPFS). Per-slug because the
// three Voynich exhibits share one seed (the Voynich folios) rendered three ways.
// Seed the Voynich from the SHARED authored content (../../viewer/fixtures/voynich.ts) — the SAME source the
// Viewer publishes from, so the Studio boots with the full Readings exhibit. Order mirrors sample-data:
// base notes → the reading notes (xywh + reading + tag bodies) → the AV notes on the o12 sound canvas
// → whole-object notes → polygons → media notes.
function seededVoynich(author: ClientId, slug: string, objectIds?: Set<string>): AnnotationSession {
  const keep = (objectId: string) => !objectIds || objectIds.has(objectId);
  const s = new AnnotationSession(author);
  for (const n of voynichNotes) {
    if (!keep(n.objectId)) continue;
    const [x, y, w, h] = n.region;
    s.createNote({ target: rectSel(canvasIdFor(BASE, slug, n.objectId), x, y, w, h), body: [{ type: "TextualBody", value: n.comment, purpose: "commenting" }] });
  }
  for (const n of voynichReadingNotes) {
    if (!keep(n.objectId)) continue;
    const [x, y, w, h] = n.xywh.split(",").map(Number) as [number, number, number, number];
    const body: W3CBody[] = [
      { type: "TextualBody", value: n.comment, purpose: "commenting" },
      ...(n.tags ?? []).map((tg) => ({ type: "TextualBody" as const, value: tg, purpose: "tagging" })),
    ];
    s.createNote({ target: rectSel(canvasIdFor(BASE, slug, n.objectId), x, y, w, h), body, ...(n.reading ? { reading: n.reading } : {}) });
  }
  if (keep("ex-voynich.o12")) {
    for (const a of voynichAvNotes) {
      const [start, end] = a.t.split(",").map(Number) as [number, number];
      const body: W3CBody[] = [
        { type: "TextualBody", value: a.comment, purpose: "commenting" },
        ...(a.tags ?? []).map((tg) => ({ type: "TextualBody" as const, value: tg, purpose: "tagging" })),
      ];
      s.createNote({ target: timeSel(canvasIdFor(BASE, slug, "ex-voynich.o12"), start, end), body, ...(a.reading ? { reading: a.reading } : {}) });
    }
  }
  // Whole-object (Object-level) Notes — a BARE canvas IRI target string, no selector (ADR-0018). The Studio
  // frames the whole object like the published Viewer.
  for (const n of voynichWholeObjectNotes) {
    if (!keep(n.objectId)) continue;
    s.createNote({ target: canvasIdFor(BASE, slug, n.objectId), body: [{ type: "TextualBody", value: n.comment, purpose: "commenting" }] });
  }
  // POLYGON regions (Archie-f4fb) — the SvgSelector analogue of rectSel above. Seeded after the
  // whole-object notes, matching sample-data.ts's append order, so the Studio session and the
  // published bake carry the same notes in the same order. THE CARRY CONTRACT:
  // `VoynichPolygonNote` is read HERE and in `apps/viewer/fixtures/sample-data.ts` — a field only one
  // of them carries is a silent seed divergence.
  for (const n of voynichPolygonNotes) {
    if (!keep(n.objectId)) continue;
    s.createNote({
      target: polySel(canvasIdFor(BASE, slug, n.objectId), n.points),
      body: [{ type: "TextualBody", value: n.comment, purpose: "commenting" }],
    });
  }
  // Media-bearing whole-object notes (Archie-0cc6 review) — LAST, matching sample-data.ts's append order.
  // CARRY CONTRACT: `VoynichMediaNote` is read HERE and in `apps/viewer/fixtures/sample-data.ts`.
  for (const n of voynichMediaNotes) {
    if (!keep(n.objectId)) continue;
    s.createNote({
      target: canvasIdFor(BASE, slug, n.objectId),
      body: [{ type: "TextualBody", value: n.comment, purpose: "commenting" }],
    });
  }
  return s;
}
function seededAtlas(author: ClientId): AnnotationSession {
  const s = new AnnotationSession(author);
  for (const n of atlasNotes) {
    const [x, y, w, h] = n.region;
    s.createNote({
      target: rectSel(canvasIdFor(BASE, "language-atlas", n.objectId), x, y, w, h),
      body: [{ type: "TextualBody", value: n.comment, purpose: "commenting" }],
      ...(n.reading ? { reading: n.reading } : {}),
    });
  }
  return s;
}
// Seed the geo-map prototype with the SHARED city pins (../../viewer/fixtures/geo.ts → geoNotes) so the
// exhibit isn't empty and the lng/lat readout is immediately visible. The pixel region + geo bbox were
// computed ONCE in the shared fixture, so this Studio seed and the Viewer's published bake place pin-for-pin
// identical notes. Each pin is an ordinary pixel-selector note; the map surface keeps it geo-anchored.
function seededGeo(author: ClientId): AnnotationSession {
  const s = new AnnotationSession(author);
  for (const n of geoNotes) {
    s.createNote({
      target: rectSel(canvasIdFor(BASE, "geo-map", n.objectId), n.x, n.y, n.w, n.h),
      body: [{ type: "TextualBody", value: n.comment, purpose: "commenting" }],
      geo: n.geo, // geo-truth (Q4)
    });
  }
  return s;
}

// Seed the Sampler with its transcript notes (time-ranged, on sv1/sa1) + the media-bearing whole-object
// note, from the SHARED ../../viewer/fixtures/sampler.ts — so the Studio seed and the Viewer's published
// bake carry the same notes. The video frame note gives the AvEditor a marker to land on in video mode.
function seededSampler(author: ClientId): AnnotationSession {
  const s = new AnnotationSession(author);
  for (const n of [...samplerVideoNotes, ...samplerAudioNotes]) {
    const [start, end] = n.t.split(",").map(Number) as [number, number];
    s.createNote({
      target: timeSel(canvasIdFor(BASE, "sampler", n.objectId), start, end),
      // Tags carried here too (V53) — the other reader of `SamplerTimeNote.tags` is
      // `apps/viewer/fixtures/sample-data.ts`. Same shape as the voynich AV loop above.
      body: [
        { type: "TextualBody", value: n.comment, purpose: "commenting" },
        ...(n.tags ?? []).map((tg) => ({ type: "TextualBody" as const, value: tg, purpose: "tagging" })),
      ],
    });
  }
  for (const n of samplerMediaNotes) {
    s.createNote({
      target: canvasIdFor(BASE, "sampler", n.objectId), // bare canvas IRI — whole-object note
      body: [{ type: "TextualBody", value: n.comment, purpose: "commenting" }],
    });
  }
  return s;
}

/** A new session with the notes of the example that has this slug. */
export const seeded = (author: ClientId, slug: string): AnnotationSession =>
  slug === "voynich-rosettes" ? seededVoynich(author, "voynich-rosettes", new Set(["ex-voynich.o9"]))
  : slug === "voynich" ? seededVoynich(author, "voynich")
  : slug === "voynich-reading" ? seededVoynich(author, "voynich-reading")
  : slug === "language-atlas" ? seededAtlas(author)
  : slug === "geo-map" ? seededGeo(author)
  : slug === "sampler" ? seededSampler(author)
  : new AnnotationSession(author);
