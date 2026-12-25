// Tag reads over internal AnnotationRecords (ADR-0007: Tags = a body with purpose:tagging). The
// accessors for the published W3C shape are in published.ts.

import type { AnnotationRecord } from "../wadm/types.js";
import { bodyList } from "./body.js";

/** Tag values on a Note (bodies with purpose:tagging). */
export function tagsOf(record: AnnotationRecord): string[] {
  return bodyList(record)
    .filter((b) => (b as { purpose?: string }).purpose === "tagging")
    .map((b) => (b as { value?: unknown }).value)
    .filter((v): v is string => typeof v === "string" && v.trim().length > 0);
}
