import type { Component } from "svelte";

/** Memoize a component import so conditional UI stays out of the boot bundle. */
export function lazyComponent<T extends Component<never>>(load: () => Promise<{ default: T }>) {
  let component = $state<T | null>(null);
  let failed = $state(false);
  let started = false;

  return {
    preload(): void {
      if (started) return;
      started = true; // for good: the browser answers a second import() with the same failure
      void load()
        .then((module) => { component = module.default; })
        .catch((e: unknown) => { failed = true; console.error("Couldn't load a part of Studio:", e); });
    },
    /** It will not come. Only a reload of the page asks for it again. */
    get failed(): boolean { return failed; },
    get current(): T | null {
      this.preload();
      return component;
    },
  };
}
