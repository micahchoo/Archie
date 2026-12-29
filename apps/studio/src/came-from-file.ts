// Which of two versions came with a colleague's file. A note has a name only when its author gave one, so two people
// without a name look the same, and only the join knows who wrote where. It is kept in this browser, beside the library:
// it is about this copy, and the next person who gets the library has another "from the file".
import { readJson, writeJson } from "./persisted.js";

const KEY = "archie.cameFromFile.v1", MOST = 500;
type Came = [version: string, file: string][];
const read = (): Came => readJson(KEY, (v): v is Came => Array.isArray(v)) ?? [];

/** By its time, and not by its `rev`: an Undo of a choice brings a version back under a new one. */
export const versionKey = (id: string, { modifiedAt }: { modifiedAt: string }): string => `${id} ${modifiedAt}`;

/** The newest are kept: a version that was chosen long ago is not asked about again. */
export function rememberCameFrom(versions: readonly string[], file: string): void {
  if (versions.length === 0) return;
  const now = new Set(versions);
  writeJson(KEY, [...read().filter(([version]) => !now.has(version)), ...versions.map((v) => [v, file])].slice(-MOST));
}

/** The name of the file, for each version that came with one. */
export function cameFrom(): (version: string) => string | undefined {
  const all = new Map(read());
  return (version) => all.get(version);
}
