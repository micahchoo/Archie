// @vitest-environment happy-dom
// A private window has `getDirectory`, and it rejects. Measured on 2026-12-29: Firefox 1522 (private, and with cookies
// blocked) and WebKit 2272/2370 (a session that is not kept) give the errors below. Chromium's incognito window has a store.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { bootLibrary } from "./library-boot.js";
import { findStore, residentProjectDir, residentRootFs, STORE_REFUSED } from "./resident-store.js";
import { examplesOf } from "./stub-examples.js";

const FIREFOX = new DOMException("Security error when calling GetDirectory", "SecurityError");
const WEBKIT = new DOMException("The operation failed for an unknown transient reason (e.g. out of memory).", "UnknownError");
const window_ = (getDirectory: (() => Promise<unknown>) | undefined, usage = 0) =>
  vi.stubGlobal("navigator", { storage: { getDirectory, estimate: async () => ({ usage, quota: 1e9 }) } });
const refuses = (e: unknown) => vi.fn(async () => { throw e; });

beforeEach(() => localStorage.clear());
afterEach(async () => {
  vi.unstubAllGlobals();
  window_(undefined);
  await findStore();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([["Firefox", FIREFOX], ["WebKit", WEBKIT]])("a private window of %s has no store, and the browser is asked once", async (_, error) => {
  const ask = refuses(error);
  window_(ask);
  expect(await findStore()).toBe(false);
  const dir = (await residentProjectDir())!; // Studio works on, and all of it goes with the page
  const w = await (await dir.getFile("a.txt", { create: true })).writable();
  await w.write("shell");
  await w.close();
  expect(await (await (await (await residentProjectDir())!.getFile("a.txt")).getFile()).text()).toBe("shell");
  expect(ask).toHaveBeenCalledTimes(1);
});

it("the same private window says so again after a reload, when the page has used some space", async () => {
  window_(refuses(WEBKIT));
  await findStore();
  window_(refuses(WEBKIT), 4);
  expect(await findStore()).toBe(false);
});

it("a browser without the function has no store", async () => {
  window_(undefined);
  expect(await findStore()).toBe(false);
});

it.each([["Firefox", FIREFOX], ["WebKit", WEBKIT]])("a window of %s that had a store before is no private one", async (_, error) => {
  window_(async () => ({}));
  expect(await findStore()).toBe(true);
  window_(refuses(error));
  expect(await findStore()).toBe(true);
  await expect(residentRootFs()).rejects.toBe(error);
});

it("a store that an older Archie filled, and that fails now, is no private window", async () => {
  window_(refuses(WEBKIT), 300);
  expect(await findStore()).toBe(true);
});

it.each(["NotFoundError", "InvalidStateError", "NotReadableError", "QuotaExceededError"])("%s is a store that fails", async (name) => {
  window_(refuses(new DOMException("x", name)));
  expect(await findStore()).toBe(true);
});

it("a browser that blocks all storage can hide a library, so Archie does not open, and says why", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("localStorage", { getItem() { throw FIREFOX; }, setItem() { throw FIREFOX; } });
  window_(refuses(FIREFOX));
  expect(await findStore()).toBe(true);
  const install = vi.fn(), persist = vi.fn();
  expect(await bootLibrary({ examples: examplesOf(), install, persist })).toBe(STORE_REFUSED);
  expect(persist).not.toHaveBeenCalled();
});
