import { describe, it, expect } from "vitest";
import { tagsOf } from "./filter.js";
import { appendNew } from "../spine/log.js";
import { asClientId } from "../wadm/brand.js";

// Tag reads (ADR-0007: Tags = a body with purpose:tagging — the additive home legacy `layers`
// folded into). Layer→Tags back-compat is proven in spine/deserialize.test.ts
// ("ADR-0007: legacy archie:layers folds into Tags on load").

const alice = asClientId("alice");
const t = "t";

function note(opts: { value: string; tags?: string[] }) {
  const bodies = [{ type: "TextualBody" as const, value: opts.value }, ...(opts.tags ?? []).map((v) => ({ type: "TextualBody" as const, value: v, purpose: "tagging" }))];
  return appendNew([], { target: "c1", body: bodies, lastEditor: alice, modifiedAt: t, now: 1 }).record;
}

describe("tagsOf", () => {
  it("reads purpose:tagging bodies as tags (ignoring the comment body)", () => {
    const r = note({ value: "a comment", tags: ["medieval", "ink"] });
    expect(tagsOf(r)).toEqual(["medieval", "ink"]);
  });
  it("returns no tags for a plain comment note", () => {
    expect(tagsOf(note({ value: "y" }))).toEqual([]);
  });
});
