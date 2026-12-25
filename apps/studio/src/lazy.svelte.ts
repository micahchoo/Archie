import type { Component } from "svelte";

/** Memoize a component import so conditional UI stays out of the boot bundle. */
export function lazyComponent<T extends Component<never>>(load: () => Promise<{ default: T }>) {
  let component = $state<T | null>(null);
  let started = false;

  return {
    preload(): void {
      if (started) return;
      started = true;
      void load()
        .then((module) => { component = module.default; })
        .catch((e: unknown) => {
          started = false; // the next read of `current` tries again
          console.error("Couldn't load a part of Studio:", e);
        });
    },
    get current(): T | null {
      this.preload();
      return component;
    },
  };
}
