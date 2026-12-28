// For tests: a reading session on the given notes, as ExhibitView makes one.
import type { Reading, W3CAnnotation } from "@render/core";
import { createReadingSession, type ReadingSession } from "../reading-session.svelte.js";

export function sessionFor(notes: Record<string, W3CAnnotation[]>, readings: Reading[] = [], active: string | null = null): ReadingSession {
  const readingOf = (n: W3CAnnotation) => (n as unknown as Record<string, string | undefined>)["archie:reading"];
  const each = <T>(pick: (list: W3CAnnotation[]) => T) => Object.fromEntries(Object.entries(notes).map(([id, list]) => [id, pick(list)]));
  const data = {
    readings,
    objects: Object.keys(notes).map((id) => ({ id })),
    annotationsByObject: each((list) => list.filter((n) => !readingOf(n))),
    readingAnnotationsByObject: each((list) => Object.fromEntries(readings.map((r) => [r.id, list.filter((n) => readingOf(n) === r.id)]))),
  };
  const session = createReadingSession({ slug: "x", data: () => data });
  session.activeReading = active;
  return session;
}
