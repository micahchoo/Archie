// THE canonical note-tree walk (Phase 5) — the ONE home for the owner search, the flat list and the
// exact-id lookup. The V100 regression suites from note-arrival.test.ts and narrative-landing.test.ts
// moved here (those files now pin the thin public seams over this module); the ORDER of
// each walk (`locate` per-object interleaved, `flattenNotes` base pages first) is pinned here too.
import { describe, it, expect } from "vitest";
import { flattenNotes, locate, noteById, type NoteTreeData } from "./note-tree.js";
import type { W3CAnnotation } from "@render/core";

const ann = (id: string): W3CAnnotation => ({ id, type: "Annotation", motivation: "commenting", target: "" });

// REALISTIC IDS, DELIBERATELY (V100, Archie-67b6). This fixture used to use `"n-base"` as BOTH the
// queried id and the annotation's id. Every case then passed under the broken `a.id === noteId`
// comparison, because the two sides were literally the same string — the suite was structurally
// incapable of modelling the bug, which is how a cite rung that had NEVER resolved kept a green file.
//
// The real shapes: an annotation's `id` is the published IRI `{base}{slug}/annotations/{ULID}/v{n}`
// (publish/site.ts `citeBase`), while the address bar carries only the bare ULID (`#/<slug>/a/<ULID>`).
// Both must resolve, and the resolver must hand back the PUBLISHED id.
const BASE = "https://micahchoo.github.io/Archie/viewer/published/voynich/annotations";
const ULID_BASE = "01KVPP7FN3KRAF8B45HJQKYSZG";
const ULID_CIPHER = "01KVPP80S5NHFMEBP6XPB5X6B5";
const ULID_GONE = "01KVPQ3WXQ4PJ0614J4BEAC2XN";
const ID_BASE = `${BASE}/${ULID_BASE}/v1`;
const ID_CIPHER = `${BASE}/${ULID_CIPHER}/v2`;

const data: NoteTreeData = {
  annotationsByObject: {
    o1: [ann(ID_BASE)],
    o2: [],
  },
  readingAnnotationsByObject: {
    o2: {
      cipher: [ann(ID_CIPHER)],
      hoax: [],
    },
  },
};
const objects = [{ id: "o1" }, { id: "o2" }];

describe("locate — the canonical owner search (V100 regression home)", () => {
  it("resolves a base-page note from the ADDRESS-BAR form (a bare ULID)", () => {
    // The exact shape that never resolved: one path segment in, a full IRI in the data.
    //
    // `noteId` is the PUBLISHED id, the second half of V100: `arrivedNote` feeds Reader's
    // `initialSelected`, which is matched against `annotation.id`. Returning the caller's bare ULID
    // re-opened the same gap one layer down — the object would open and the note still never select.
    expect(locate(ULID_BASE, data, objects)).toEqual({
      objectId: "o1", reading: null, noteId: ID_BASE,
    });
  });

  it("resolves a per-reading note from the address-bar form, with its reading id", () => {
    expect(locate(ULID_CIPHER, data, objects)).toEqual({
      objectId: "o2", reading: "cipher", noteId: ID_CIPHER,
    });
  });

  it("also accepts the FULL IRI — internal callers (search, keyboard index) pass that", () => {
    expect(locate(ID_BASE, data, objects)).toEqual({
      objectId: "o1", reading: null, noteId: ID_BASE,
    });
  });

  it("ignores the VERSION — a cite minted before an edit still lands (ADR-0003)", () => {
    // ID_CIPHER is /v2; a citation captured at /v1 names the same logical note.
    expect(locate(`${BASE}/${ULID_CIPHER}/v1`, data, objects)).toEqual({
      objectId: "o2", reading: "cipher", noteId: ID_CIPHER,
    });
  });

  it("resolves an unknown id to null (tombstoned cite, ADR-0003)", () => {
    expect(locate(ULID_GONE, data, objects)).toBeNull();
  });

  it("degrades on a malformed id rather than throwing", () => {
    // A hand-edited address must land somewhere honest, never break the page.
    for (const bad of ["", "   ", "not-a-ulid", "../../etc/passwd", `${BASE}/nope/v1`]) {
      expect(locate(bad, data, objects)).toBeNull();
    }
  });
});

describe("locate — the owner-search ORDER", () => {
  it("is per-object interleaved — base(o1), readings(o1), base(o2), readings(o2) — first match wins", () => {
    // Pinned consequence: a note carried in an EARLIER object's reading page outranks the same
    // logical note in a LATER object's base page.
    const dup = ULID_BASE;
    const d: NoteTreeData = {
      annotationsByObject: { o1: [], o2: [ann(`${BASE}/${dup}/v1`)] },
      readingAnnotationsByObject: { o1: { cipher: [ann(`${BASE}/${dup}/v3`)] } },
    };
    expect(locate(dup, d, objects)).toEqual({
      objectId: "o1", reading: "cipher", noteId: `${BASE}/${dup}/v3`,
    });
  });

  it("an earlier object's base page outranks a later object's reading page", () => {
    const dup = ULID_CIPHER;
    const d: NoteTreeData = {
      annotationsByObject: { o1: [ann(`${BASE}/${dup}/v1`)] },
      readingAnnotationsByObject: { o2: { cipher: [ann(`${BASE}/${dup}/v2`)] } },
    };
    // Both walks put base(o1) before readings(o2), so the owner is also first in the flat list.
    expect(flattenNotes(d)[0]!.id).toBe(`${BASE}/${dup}/v1`);
    expect(locate(dup, d, objects)).toEqual({ objectId: "o1", reading: null, noteId: `${BASE}/${dup}/v1` });
  });

  it("still finds a reading-only note on an object with no base page key", () => {
    // An object keyed ONLY in readingAnnotationsByObject (hand-built data; published data always
    // carries the base key too, but the walk must not depend on that).
    const d: NoteTreeData = {
      annotationsByObject: { o1: [] },
      readingAnnotationsByObject: { o2: { cipher: [ann(ID_CIPHER)] } },
    };
    expect(locate(ULID_CIPHER, d, objects)).toEqual({ objectId: "o2", reading: "cipher", noteId: ID_CIPHER });
  });
});

describe("locate — the explicit object list (resolveNoteArrival's seam)", () => {
  it("respects the given object ORDER, not the map order", () => {
    // The seam's contract: `objects` is the layout's list, and first-match wins IN THAT ORDER.
    const d: NoteTreeData = {
      annotationsByObject: { a: [ann(ID_BASE)], b: [] },
      readingAnnotationsByObject: {},
    };
    expect(locate(ULID_BASE, d, [{ id: "b" }, { id: "a" }])).toEqual({
      objectId: "a", reading: null, noteId: ID_BASE,
    });
  });
});

describe("flattenNotes — the one flat list, base pages first", () => {
  it("pulls base + every reading page into one array, de-duped by id (base wins)", () => {
    const base = ann(ID_BASE);
    const onlyInReading = ann(`${BASE}/01KVPP81XQ4PJ0614J4BEAC2ZZ/v1`);
    const sharedOverlay = ann(ID_BASE); // same id as base — a reading overlay copy
    const flat = flattenNotes({
      annotationsByObject: { objA: [base] },
      readingAnnotationsByObject: { objA: { readingX: [sharedOverlay, onlyInReading] } },
    });
    const ids = flat.map((a) => a.id);
    // a note living ONLY in a non-active reading is present in the flat index (Q-4 scope = all readings)
    expect(ids).toContain(onlyInReading.id);
    expect(ids).toContain(ID_BASE);
    // de-duped: ID_BASE appears in base AND as a reading overlay, but only once (base wins)
    expect(ids.filter((id) => id === ID_BASE)).toHaveLength(1);
  });

  it("walks all base pages, then all reading pages", () => {
    // The reading note is on the EARLIER object: a per-object interleaved walk gives the reverse.
    const flat = flattenNotes({
      annotationsByObject: { o1: [], o2: [ann(ID_BASE)] },
      readingAnnotationsByObject: { o1: { cipher: [ann(ID_CIPHER)] } },
    });
    expect(flat.map((a) => a.id)).toEqual([ID_BASE, ID_CIPHER]);
  });
});

describe("noteById — exact published-id lookup (the cite panel's read)", () => {
  it("finds a note by its published id across base + reading pages", () => {
    expect(noteById(ID_CIPHER, data)?.id).toBe(ID_CIPHER);
    expect(noteById(ID_BASE, data)?.id).toBe(ID_BASE);
  });

  it("does NOT resolve a bare ULID — it is the exact-id query, not the owner search", () => {
    // Deliberately a different query from locate: callers hold the published id already.
    expect(noteById(ULID_BASE, data)).toBeUndefined();
  });

  it("returns undefined for an unknown id", () => {
    expect(noteById(`${BASE}/01KVPQ3WXQ4PJ0614J4BEAC2XN/v1`, data)).toBeUndefined();
  });
});
