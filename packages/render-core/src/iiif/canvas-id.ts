// Apart from manifest.ts, so that a start of Studio, which only needs this, does not load what makes and reads manifests.
/** objId is the last path segment of a canvas IRI `${base}{slug}/canvas/{objId}` — the one derivation,
 *  shared with the image-index projection so the two can never drift. */
export function objIdFromCanvasId(canvasId: string): string {
  const parts = canvasId.split("/");
  return parts[parts.length - 1] ?? canvasId;
}
