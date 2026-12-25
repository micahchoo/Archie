import { describe, it, expect } from "vitest";
import {
  WADM_CONTEXT,
  ARCHIE_HAS_HISTORY,
  PROV_WAS_REVISION_OF,
} from "./types.js";

// Pins the WADM constants (Q-3): published files carry these exact strings.

describe("WADM constants (Q-3)", () => {
  it("pins the canonical WADM @context IRI", () => {
    expect(WADM_CONTEXT).toBe("https://www.w3.org/ns/anno.jsonld");
  });
  it("pins the archie/prov extension keys (the head link-outs)", () => {
    expect(ARCHIE_HAS_HISTORY).toBe("archie:hasHistory");
    expect(PROV_WAS_REVISION_OF).toBe("prov:wasRevisionOf");
  });
});
