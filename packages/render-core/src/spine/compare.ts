// The one ordering every projection and serialized page sorts by. Code-unit order, not locale:
// output must be byte-stable across machines, and the full and incremental projections must agree.
// Internal to the package: not re-exported from spine/index.ts.

import type { DagRecord } from "./log.js";

export function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Projection order: by logicalId, then rev. */
export function cmpRecord(x: DagRecord<string>, y: DagRecord<string>): number {
  return cmp(x.logicalId, y.logicalId) || cmp(x.rev, y.rev);
}
