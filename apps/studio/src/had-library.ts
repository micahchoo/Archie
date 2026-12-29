// Was there a library in this browser? A browser that lost its store makes a new, empty one and gives no error, so Archie
// would look as on the first day. The answer is beside the store and not in it. It is written only while an exhibit of the
// person's is stored: an empty Archie, and one whose exhibits the person deleted, leave none.
import { loadLastBinding } from "./binding.js";
import { readJson, safeRemove, writeJson } from "./persisted.js";
import { canStage } from "./resident-store.js";

const KEY = "archie.hadLibrary.v1";
/** `savedTo`: the folder or file that the lost library was saved to, and the key of the folder. Without it nobody knows
 *  whether there is a copy: Archie does not note a file that was exported, or a link that had ended. */
export interface LostLibrary { lost: true; savedTo?: { kind: "folder" | "file"; name: string; id?: string } }
type Noted = LostLibrary | { lost: false };
const noted = (): Noted | null => readJson<Noted>(KEY);

/** Does the library that is open have an exhibit of the person's? Not for a store in memory: another tab of the private
 *  window would then miss a library that is only in this one. */
export function noteLibrary(hasOwn: boolean): void {
  if (!canStage()) return;
  if (hasOwn) writeJson(KEY, { lost: false } satisfies Noted);
  else if (!noted()?.lost) safeRemove(KEY);
}
/** The start found an empty store, and nobody asked for one. Before the link is ended, because that can name a copy. */
export function noteEmptyStore(): void {
  if (!noted() || !canStage()) return; // silent in a Firefox whose store is damaged: it had lost localStorage too, so nothing here can know
  const { kind, name, handleKey } = loadLastBinding();
  writeJson(KEY, { lost: true, ...(kind !== "unbound" && name ? { savedTo: { kind, name, ...(handleKey ? { id: handleKey } : {}) } } : {}) } satisfies Noted);
}
/** What to tell the person, at each start until they have dismissed it or have an exhibit again. */
export function lostLibrary(): LostLibrary | null {
  const is = noted();
  return is?.lost ? is : null;
}
export const forgetLostLibrary = (): void => safeRemove(KEY);
