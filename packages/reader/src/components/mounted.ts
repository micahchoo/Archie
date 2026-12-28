// Mounts a real component in a unit test: click it, read the DOM back. No layout, no canvas.
//
// A test file that imports this must carry the happy-dom pragma and mock `svelte` with its client build
// (see note-tags.test.ts): vitest resolves the bare import to the server build, which cannot mount.
import { flushSync, mount, unmount, type Component } from "svelte";
import { memoryHost } from "../memory-host.js";
import { createReader, provideReader, type Reader } from "../reader.svelte.js";

let app: Record<string, unknown> | undefined;
let frame: { destroy(): void } | undefined;

/** Mounts it in a reader of its own, and returns that reader. */
export function show<P extends Record<string, unknown>>(component: Component<P>, props: P): Reader {
  const reader = createReader(memoryHost("", () => {}, ""));
  const inReader: Component<P> = (...args) => {
    provideReader(reader);
    return component(...args);
  };
  frame = reader.frame(document.body);
  app = mount(inReader, { target: document.body, props });
  flushSync();
  return reader;
}

/** Call this in `afterEach`. */
export async function hide(): Promise<void> {
  if (app) await unmount(app);
  app = undefined;
  frame?.destroy();
  frame = undefined;
  document.body.innerHTML = "";
}

export function one<E extends Element = HTMLElement>(selector: string): E {
  const el = document.querySelector<E>(selector);
  if (!el) throw new Error(`nothing matches ${selector}`);
  return el;
}

export const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)];

export function click(el: string | HTMLElement): void {
  (typeof el === "string" ? one(el) : el).click();
  flushSync();
}

export function type(selector: string, value: string): void {
  const input = one<HTMLInputElement>(selector);
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
}

/** What a browser does when a picture cannot load. */
export function failToLoad(selector: string): void {
  one(selector).dispatchEvent(new Event("error"));
  flushSync();
}
