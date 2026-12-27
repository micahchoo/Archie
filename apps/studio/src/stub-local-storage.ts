import { vi } from "vitest";

/** Test helper: the node env has no `localStorage`, so stub it over a Map the test can read and prime.
 *  Call it again with the same Map to reinstall the stub after `vi.unstubAllGlobals()` or a throwing stub. */
export function stubLocalStorage(store = new Map<string, string>()): Map<string, string> {
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    key: (i: number) => [...store.keys()][i] ?? null,
    get length() { return store.size; },
  });
  return store;
}
