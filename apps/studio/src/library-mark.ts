// The mark of the open library, in each folder that Studio writes it to (`library` in archie.json). It is how Studio knows
// that folder again (folder-place.ts): the items of a kept example have the same ids in every library of every person.
//
// A random name, so it says nothing about the person, although a website is public. A library that takes the place of
// this one gets another mark. So does this one, when the browser forgets it: then Studio no longer knows the folder, and
// writes beside it, not over it.
import { mintUlid } from "@render/core";
import { openLibraryId } from "./open-library.js";
import { readJson, safeSet } from "./persisted.js";

const KEY = "archie.libraryMark.v1";

/** Undefined: this browser cannot keep one. */
export function libraryMark(): string | undefined {
  const of = openLibraryId(), kept = readJson<{ of?: unknown; mark?: unknown }>(KEY);
  if (kept && kept.of === of && typeof kept.mark === "string") return kept.mark;
  const mark = mintUlid();
  return safeSet(KEY, JSON.stringify({ of, mark })) ? mark : undefined;
}
