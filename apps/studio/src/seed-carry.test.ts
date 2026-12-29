// The seed CARRY CONTRACT, asserted (Archie-f4fb / Archie-4524).
//
// The shared fixtures under `apps/viewer/fixtures/` are read TWICE — by the Viewer's published bake
// (`sample-data.ts`) and by the Studio's seeded session (`example-notes.ts`) — and the two mapping loops
// are hand-written. A field only one of them carries is a SILENT divergence: both apps compile, both
// suites pass, and the Studio simply boots without a note the published demo shows. `sampler.ts:84-90`
// already writes that contract down for `SamplerTimeNote.tags`; nothing enforced it.
//
// This is the enforcement, and it is deliberately about the two NEWEST carries — the ones with no
// history of being noticed. `render-core`'s `model/carry.ts` sentinels make a dropped MODEL field a
// compile error; these fixture loops are outside that mechanism (they map fixture-local interfaces,
// not model types), so a runtime assertion is what is available.
import { describe, it, expect } from "vitest";
import { asClientId, selectorOf, shapeLabel, type W3CAnnotation, type W3CSelector } from "@render/core";
import { seededFor } from "./seed-data.js";
import { voynichPolygonNotes, polygonSelectorValue, voynichAvNotes } from "../../viewer/fixtures/voynich-notes.js";

const author = asClientId("test-author");
const notesOf = async (slug: string) => {
  const make = seededFor(author, slug);
  expect(make, `no seed factory for ${slug}`).not.toBeNull();
  return (await make!()).notes(); // the head projection — what the Studio actually renders, not the raw log
};

describe("the Studio seed carries what the Viewer's bake carries", () => {
  it("seeds the polygon region on both o9 exhibits, with the IDENTICAL selector value", async () => {
    // Byte-identical markup, not merely "a polygon": the two seeds mint the value through the same
    // shared helper precisely so a curator opening `voynich` in the Studio sees the same geometry the
    // published demo shows. Comparing the VALUE is what would catch one side reformatting the points.
    // LITERAL counts, not `voynichPolygonNotes.length` — the grid seeds BOTH polygons, the o9-only
    // exhibit seeds one. Deriving either number from the fixture would make emptying it assert nothing.
    //
    // SORTED because the seed's head order is not deterministic:
    //   · `seededVoynich` calls `AnnotationSession.createNote`, which mints its record through
    //     `newRecord` with NO seeded rng — so the ULID's random suffix is `Math.random` per run. (The
    //     VIEWER's bake is different and deterministic: `buildVoynichLog` threads `seededRng(slugSeed)`
    //     into `appendNew` for exactly this reason, ADR-0014 durable anchors.)
    //   · `notes()` → `heads()` → `projectHeads` (`spine/heads.ts:52-59`) returns
    //     `.sort((x, y) => cmp(x.logicalId, y.logicalId) || cmp(x.rev, y.rev))`.
    // Two notes created in the same millisecond share a ULID time prefix, so the random suffix decides
    // their order — a 50/50 flip on every run.
    //
    // Sorting both sides drops ONLY the ordering, which was never part of the claim. Every byte of every
    // polygon is still compared, so this still answers *which* polygons, not merely how many — the
    // property BLOCKER-1's fix exists for. A count, or a set-membership check, would not.
    const values = async (slug: string) =>
      (await notesOf(slug))
        .map((r) => selectorOf(r as unknown as W3CAnnotation))
        .filter((s): s is W3CSelector => s !== null && shapeLabel(s) === "Polygon")
        .map((s) => s.value)
        .sort(); // stable content key — the seed's head order is not deterministic (see above)
    const expected = voynichPolygonNotes.map((n) => polygonSelectorValue(n.points)).sort();
    // The fixture entry authored for an OBJECT — identity, not array position. `voynichPolygonNotes[0]`
    // would silently retarget if the array were ever reordered, which is the same coupling the sort
    // above exists to remove (measured: reversing the array reddened this file while the viewer twin,
    // already keyed on objectId, stayed green).
    const polygonOn = (objectId: string) => {
      const n = voynichPolygonNotes.find((x) => x.objectId === objectId);
      expect(n, `no polygon fixture authored on ${objectId}`).toBeDefined();
      return n!;
    };
    expect(await values("voynich"), "the grid does not seed both polygons").toHaveLength(2);
    expect(await values("voynich")).toEqual(expected);
    // The o9-only exhibit: one polygon, and the RIGHT one. Single-element, so order cannot bite here —
    // but it is asserted by VALUE rather than by count for the same reason as above. This is the
    // assertion that goes red when `keep()` stops filtering.
    expect(await values("voynich-rosettes"), "the o9-only exhibit no longer filters the o5 polygon out").toHaveLength(1);
    expect((await values("voynich-rosettes"))[0]).toBe(polygonSelectorValue(polygonOn("ex-voynich.o9").points));
  });

  it("seeds the AV note's `reading`, which is the field a legend will read", async () => {
    // Archie-4524's fixture half. The Studio's AV loop spreads `reading` conditionally
    // (`example-notes.ts` seededVoynich); dropping that spread is a one-character edit that nothing else
    // would notice, and it would make the eventual legend list nothing in the Studio while the
    // published demo listed it.
    const expected = voynichAvNotes.find((a) => a.reading)!.reading;
    const readings = (await notesOf("voynich"))
      .filter((r) => {
        const s = selectorOf(r as unknown as W3CAnnotation);
        return s !== null && s.type === "FragmentSelector" && s.value.startsWith("t=");
      })
      .map((r) => (r as { reading?: string }).reading)
      .filter((x): x is string => !!x);
    expect(readings).toEqual([expected]);
  });
});
