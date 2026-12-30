import type { Component } from "svelte";

/** Memoize the import of a part of Studio, so that it stays out of the boot bundle. */
export function lazyPart<T>(load: () => Promise<T>) {
  let part = $state.raw<T | null>(null);
  let failed = $state(false);
  let started: Promise<void> | undefined;

  const ready = (): Promise<void> => (started ??= load() // once: the browser answers a second import() with the same failure
    .then((loaded) => { part = loaded; })
    .catch((e: unknown) => { failed = true; console.error("Couldn't load a part of Studio:", e); }));

  return {
    preload(): void { void ready(); },
    /** Resolves when the part is here, or when it is known that it will not come. */
    ready,
    /** It will not come. Only a reload of the page asks for it again. */
    get failed(): boolean { return failed; },
    /** It is here already. This does not ask for it. */
    get here(): boolean { return part !== null; },
    get current(): T | null {
      void ready();
      return part;
    },
  };
}

/** `lazyPart` for one component: conditional UI that stays out of the boot bundle. */
export function lazyComponent<T extends Component<never>>(load: () => Promise<{ default: T }>) {
  return lazyPart(() => load().then((module) => module.default));
}
