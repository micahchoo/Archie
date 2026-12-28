// Is another Studio tab open? The writer role (writer-lock.svelte.ts) cannot say: a tab that lost it, and was too busy
// to hear so, can still have items that nobody has stored. The browser takes this lock from a tab only when it ends.
const OPEN = "archie.open-tab";
/** A browser can be without them, and an unsafe address too. */
const locks = (): LockManager | undefined => (navigator as { locks?: LockManager }).locks;

export function tabIsOpen(): void {
  void locks()?.request(OPEN, { mode: "shared" }, () => new Promise<never>(() => {})).catch(() => {});
}
export async function otherTabs(): Promise<"none" | "some" | "unknown"> {
  const held = (await locks()?.query())?.held?.filter((lock) => lock.name === OPEN).length ?? 0;
  return held === 0 ? "unknown" : held === 1 ? "none" : "some";
}
