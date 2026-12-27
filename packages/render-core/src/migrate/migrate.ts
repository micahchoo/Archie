// Schema version constants, the write stamp, and the legacy `layers` fold. Read-time migration of
// published trees lives in `tree.ts`.
import type { AnnotationRecord, W3CBody, W3CTextualBody } from "../wadm/types.js";

/**
 * Current on-disk schema version. v1 docs are stamped so a later version can migrate them.
 *
 * THE RULE: `version` names the OLDEST reader that works. An older Archie refuses a higher number, to
 * read and to write. So an added field never raises it. Raise it only when an older reader would show
 * the library wrongly.
 */
export const SCHEMA_VERSION = 1;

/**
 * Version of the baked-image format (display masters and thumbnails). Studio stamps it as a
 * `.bake-schema` marker in each asset directory, and reads a directory stamped with a DIFFERENT version
 * as "not stored". Nothing re-bakes a master, so a bump must ship with a migration: without one, every
 * imported image disappears from the libraries people already have.
 */
export const BAKE_SCHEMA_VERSION = 1;

/**
 * Per-record fold, applied at load to any record that still carries legacy `archie:layers`.
 * ADR-0007: fold a legacy multi-valued `layers` value into Tags (purpose:tagging
 * bodies), losslessly, and drop `layers`. A Reading is single/exclusive so it CANNOT absorb a
 * multi-value `layers` without data-loss; Tags are additive and absorb `string[]` cleanly — so the
 * old undifferentiated "layer" maps onto the additive side of the Frame-C split. Idempotent: no
 * `layers` → returned unchanged.
 *
 * WIRED at the deserialize/load boundary (`spine/deserialize.ts` recordFromHistoryAnnotation, which
 * every load path funnels through — OPFS reload, working-library cold-read, ZIP import). `layers` is
 * retired from the `AnnotationRecord` type and no longer written or serialized; this fold is the sole
 * remaining consumer of legacy `archie:layers` data. It reads/strips `layers` via cast since the field
 * is no longer typed.
 */
export function foldLayersIntoTags(record: AnnotationRecord): AnnotationRecord {
 const layers = (record as { layers?: string[] }).layers;
 if (layers === undefined || layers.length === 0) return record;
 const bodies: W3CBody[] =
  record.body === undefined ? [] : Array.isArray(record.body) ? [...record.body] : [record.body];
 const existingTags = new Set(
  bodies
   .filter((b): b is W3CTextualBody => (b as W3CTextualBody).purpose === "tagging")
   .map((b) => b.value),
 );
 for (const layer of layers) {
  if (!existingTags.has(layer)) bodies.push({ type: "TextualBody", value: layer, purpose: "tagging" });
 }
 const rest = { ...record };
 delete (rest as { layers?: string[] }).layers;
 return { ...rest, body: bodies };
}

/** Stamp the current schema version onto a document (call when writing). */
export function stamp<T extends object>(doc: T): T & { schemaVersion: number } {
 return { ...doc, schemaVersion: SCHEMA_VERSION };
}
