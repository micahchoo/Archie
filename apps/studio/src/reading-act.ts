// A reading that was added or changed, as an act that Undo takes back. The removal of one is in App: it moves notes too.
import type { Reading } from "@render/core";
import type { Act } from "./undo-line.svelte.js";

const same = (a: Reading | undefined, b: Reading | undefined) => JSON.stringify(a) === JSON.stringify(b);

/** The act that leads from `before` to `after`, which differ in one reading. Null: nothing is different. */
export function readingAct(deps: { now: () => readonly Reading[]; write: (readings: Reading[]) => void }, before: readonly Reading[], after: readonly Reading[]): Act | null {
  const wrote = after.find((r) => !same(r, before.find((b) => b.id === r.id)));
  if (!wrote) return null;
  const was = before.find((r) => r.id === wrote.id);
  const now = () => deps.now().find((r) => r.id === wrote.id);
  const put = (from: Reading | undefined, to: Reading | undefined) => {
    if (!same(now(), from)) return; // somebody changed it since
    const all = deps.now();
    deps.write(!to ? all.filter((r) => r.id !== wrote.id) : from ? all.map((r) => (r.id === to.id ? to : r)) : [...all, to]);
  };
  return {
    message: () => (same(now(), wrote) ? `${was ? "Changed" : "Added"} the reading “${wrote.name}”.` : null),
    undo: () => put(wrote, was),
    redo: () => put(was, wrote),
  };
}
