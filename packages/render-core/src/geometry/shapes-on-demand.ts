import { isPlainShape, readShapesWith, selectorOf, type AnnotationLike } from "./selector.js";

/** Load what reads the shapes of other programs, when a note has one. Without it these notes are only in the list. */
export async function readyForShapes(notes: readonly AnnotationLike[]): Promise<void> {
  if (notes.every((note) => { const s = selectorOf(note); return !s || isPlainShape(s); })) return;
  try { readShapesWith((await import("./outline.js")).outlineOf); }
  catch (e) { console.warn("the shapes of some notes cannot be shown: their code did not load", e); }
}
