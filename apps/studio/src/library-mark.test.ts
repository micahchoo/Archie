import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { libraryMark } from "./library-mark.js";
import { forgetLibraryForTests, openedLibrary } from "./open-library.js";
import { stubLocalStorage } from "./stub-local-storage.js";

beforeEach(() => { forgetLibraryForTests(); stubLocalStorage(new Map()); });
afterEach(() => vi.unstubAllGlobals());

it("a library keeps its mark, and the one that takes its place gets another", () => {
  const first = libraryMark();
  expect(first).toMatch(/^\w{26}$/);
  expect(libraryMark()).toBe(first);
  openedLibrary("second");
  expect(libraryMark()).not.toBe(first);
});

it("a browser that stores nothing has no mark: a new one each time would prove nothing", () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => { throw new Error("full"); } });
  expect(libraryMark()).toBeUndefined();
});
