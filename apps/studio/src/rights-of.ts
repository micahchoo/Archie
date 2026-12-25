import type { RightsFields } from "@render/core";

/** Projects a library, exhibit or object to its FULL RightsFields (incl. the Dublin Core `metadata`
 *  entries — Archie-5a9b audit: a projection that drops a field trains callers to clobber it).
 *  Read-side only: write-backs stay KEYED patches and never spread this whole object. */
export function rightsOf(m: RightsFields): RightsFields {
  return {
    ...(m.rights ? { rights: m.rights } : {}),
    ...(m.requiredStatement ? { requiredStatement: m.requiredStatement } : {}),
    ...(m.metadata && m.metadata.length ? { metadata: m.metadata } : {}),
  };
}
