import { describe, it, expect } from "vitest";
import { stamp, SCHEMA_VERSION } from "./migrate.js";

describe("stamp / SCHEMA_VERSION (v1 baseline)", () => {
  it("stamps the current schema version onto a document", () => {
    expect(stamp({ a: 1 })).toEqual({ a: 1, schemaVersion: SCHEMA_VERSION });
  });
});
