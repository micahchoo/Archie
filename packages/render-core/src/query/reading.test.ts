import { describe, it, expect } from "vitest";
import { tagsOf } from "./filter.js";
import { foldLayersIntoTags } from "../migrate/migrate.js";
import { appendNew, appendEdit } from "../spine/log.js";
import { toHistory, toHeadsPage, headsPagesByReading, citationIdMap } from "../spine/serialize.js";
import { fromHistory } from "../spine/deserialize.js";
import { projectHeads } from "../spine/heads.js";
import { asClientId } from "../wadm/brand.js";
import type { AnnotationRecord, AnnotationLog } from "../wadm/types.js";

// READINGS corpus (ADR-0007). A Reading is a SINGLE, mutually-exclusive interpretive pass per note
// (vs the deprecated multi-valued `layers`). This pins the target semantics for the Layer→Reading
// reframe (expand-and-contract Phase 1, sub-phase 1A: model + query + log threading). The
// serialize/deserialize round-trip + heads-page carrying are sub-phase 1B.

const alice = asClientId("alice");
const t = "t";

function note(opts: { value: string; target?: string; reading?: string; tags?: string[] }): AnnotationRecord {
  const bodies = [
    { type: "TextualBody" as const, value: opts.value },
    ...(opts.tags ?? []).map((v) => ({ type: "TextualBody" as const, value: v, purpose: "tagging" })),
  ];
  return appendNew([], {
    target: opts.target ?? "c1",
    body: bodies,
    lastEditor: alice,
    modifiedAt: t,
    now: 1,
    ...(opts.reading ? { reading: opts.reading } : {}),
  }).record;
}

describe("the keystone — rival readings of the SAME region coexist (ADR-0007)", () => {
  it("two notes on one region, different readings, keep their own reading; no merge conflict", () => {
    const region = "folio1#xywh=pixel:10,10,50,50";
    const cipher = note({ value: "enciphered noun-phrase", target: region, reading: "cipher" });
    const hoax = note({ value: "meaningless glyph-string", target: region, reading: "hoax" });
    expect([cipher.reading, hoax.reading]).toEqual(["cipher", "hoax"]);
    // Different logicalIds → these are DIFFERENT notes, never a version conflict (the Q12 synergy):
    // competing readings coexist; merge only reconciles same-logicalId divergence.
    expect(cipher.logicalId).not.toBe(hoax.logicalId);
  });
});

describe("appendEdit carries the reading forward unless changed", () => {
  it("keeps the reading when the edit omits it", () => {
    const r = note({ value: "x", reading: "cipher" });
    const { record } = appendEdit([r], r.logicalId, {
      body: { type: "TextualBody", value: "x2" },
      lastEditor: alice,
      modifiedAt: t,
      now: 2,
    });
    expect(record.reading).toBe("cipher");
  });
  it("changes the reading when the edit sets it", () => {
    const r = note({ value: "x", reading: "cipher" });
    const { record } = appendEdit([r], r.logicalId, { reading: "hoax", lastEditor: alice, modifiedAt: t, now: 2 });
    expect(record.reading).toBe("hoax");
  });
});

describe("reading round-trips through serialize/deserialize (sub-phase 1B)", () => {
  it("round-trips the reading: log -> history -> log", () => {
    const { log } = appendNew([], { target: "c1", body: { type: "TextualBody", value: "x" }, reading: "cipher", lastEditor: alice, modifiedAt: t, now: 1 });
    const reloaded = fromHistory(Object.values(toHistory(log, { baseUrl: "b/" }).pages));
    expect(reloaded[0]!.reading).toBe("cipher");
  });
  it("carries archie:reading onto the heads page, forward through an edit", () => {
    const r = note({ value: "x", reading: "cipher" });
    const { log } = appendEdit([r], r.logicalId, { body: { type: "TextualBody", value: "x2" }, lastEditor: alice, modifiedAt: t, now: 2 });
    const item = toHeadsPage(log, "p", { baseUrl: "b/" }).items[0] as unknown as Record<string, unknown>;
    expect(item["archie:reading"]).toBe("cipher");
  });
  it("a base note (no reading) carries no archie:reading on the heads page", () => {
    const item = toHeadsPage([note({ value: "x" })], "p", { baseUrl: "b/" }).items[0] as unknown as Record<string, unknown>;
    expect(item["archie:reading"]).toBeUndefined();
  });
});

describe("migration — legacy layers fold into Tags, losslessly (sub-phase 1C, ADR-0007)", () => {
  // `layers` is retired from the model (the field no longer exists on AnnotationRecord / NewNoteInput),
  // so legacy data is simulated by attaching the raw value via cast — exactly how deserialize.ts hands
  // it to foldLayersIntoTags after reading `archie:layers` off old persisted JSON.
  const withLegacyLayers = (r: AnnotationRecord, layers: string[]): AnnotationRecord =>
    Object.assign({}, r, { layers }) as AnnotationRecord;
  it("folds every layer into a purpose:tagging body and drops layers (no data loss)", () => {
    const r = withLegacyLayers(note({ value: "comment" }), ["conservation", "iconography"]);
    const m = foldLayersIntoTags(r);
    expect(tagsOf(m).sort()).toEqual(["conservation", "iconography"]);
    expect((m as { layers?: string[] }).layers).toBeUndefined();
    expect(m.reading).toBeUndefined(); // migration does NOT guess a reading — the curator re-curates
  });
  it("does not duplicate a layer already present as a tag", () => {
    const r = withLegacyLayers(note({ value: "c", tags: ["ink"] }), ["ink", "gold"]);
    const m = foldLayersIntoTags(r);
    expect(tagsOf(m).sort()).toEqual(["gold", "ink"]);
  });
  it("is idempotent / a no-op for a record with no layers", () => {
    const r = note({ value: "x", reading: "cipher" });
    expect(foldLayersIntoTags(r)).toBe(r);
  });
});

describe("headsPagesByReading — partition a canvas into per-Reading AnnotationPages (Phase 2, ADR-0007)", () => {
  const pageId = (r: string | undefined) => (r === undefined ? "ann.json" : `ann-${r}.json`);
  const coll = (r: string) => `coll/${r}`;
  function headsWith(readings: (string | undefined)[]) {
    let log: AnnotationLog = [];
    readings.forEach((reading, i) => {
      log = appendNew(log, { target: "c1", body: { type: "TextualBody", value: `n${i}` }, lastEditor: alice, modifiedAt: t, now: i + 1, ...(reading ? { reading } : {}) }).log;
    });
    return { heads: projectHeads(log), ids: citationIdMap(log, "b/") };
  }

  it("emits base + one page per reading; base first then sorted; partOf only on readings", () => {
    const { heads, ids } = headsWith(["cipher", undefined, "hoax", "cipher"]);
    const out = headsPagesByReading(heads, ids, pageId, coll);
    expect(out.map((o) => o.reading)).toEqual([undefined, "cipher", "hoax"]);
    expect(out[0]!.page.partOf).toBeUndefined(); // base page has no partOf
    expect(out[1]!.page.partOf).toEqual([{ id: "coll/cipher", type: "AnnotationCollection" }]);
    expect(out[1]!.page.items).toHaveLength(2); // two cipher notes
    expect(out[0]!.page.items).toHaveLength(1); // one base note
  });
  it("a reading absent from the heads emits NO page (zero-note readings are silent)", () => {
    const { heads, ids } = headsWith(["cipher"]);
    expect(headsPagesByReading(heads, ids, pageId, coll).map((o) => o.reading)).toEqual(["cipher"]);
  });
  it("base-only heads → a single base page, no partOf", () => {
    const { heads, ids } = headsWith([undefined, undefined]);
    const out = headsPagesByReading(heads, ids, pageId, coll);
    expect(out).toHaveLength(1);
    expect(out[0]!.reading).toBeUndefined();
    expect(out[0]!.page.partOf).toBeUndefined();
  });
});
