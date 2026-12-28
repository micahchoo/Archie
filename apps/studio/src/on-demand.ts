/** The functions of a part of Studio that loads when one of them is first called. `preload` starts that early.
 *  Each function must return a promise, because the caller waits for the part too. */
export function onDemand<T extends { [K in keyof T]: (...args: never[]) => Promise<unknown> }>(load: () => Promise<T>) {
  let part: Promise<T> | undefined;
  // A failed load is forgotten, so that the next call tries again.
  const get = () => (part ??= load().catch((e: unknown) => { part = undefined; throw e; }));
  const calls = new Proxy({} as T, {
    get: (_, name) => async (...args: never[]) => (await get())[name as keyof T](...args),
  });
  // A failure is not reported here: the call that needs the part reports it.
  return { calls, preload: () => void get().catch(() => {}) };
}
