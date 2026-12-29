// The code that reads Studio's library is larger than a quarter of the start code. A visitor who has no such library must not get it.
import { WORKING_PROJECT } from "@render/core";
import { afterEach, expect, it, vi } from "vitest";
import { fakeOpfsRoot } from "./fake-opfs.js";
import { createOpenLibrary } from "@render/reader/library";
import { HOME } from "./home-library.js";

const loaded = vi.hoisted(() => vi.fn());
vi.mock("./studio-library.js", (original) => { loaded(); return original(); });
afterEach(() => { vi.unstubAllGlobals(); });

it("reads nothing where Studio has never been, and says so once", async () => {
  const info = vi.spyOn(console, "info").mockImplementation(() => {});
  for (const storage of [undefined, { getDirectory: async () => fakeOpfsRoot({ "another-app/notes.json": "{}" }) }]) {
    vi.stubGlobal("navigator", { storage });
    expect(await HOME.readLiveTree()).toBeNull();
  }
  expect(info).toHaveBeenCalledTimes(2);
  expect(loaded).not.toHaveBeenCalled();
});

it("a storage that cannot be read is no empty one", async () => {
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => ({ getDirectoryHandle: async () => { throw new DOMException("not now", "InvalidStateError"); } }) } });
  await expect(HOME.readLiveTree()).rejects.toThrow("not now");
});

it("reads the library where there is one", async () => {
  vi.stubGlobal("navigator", { storage: { getDirectory: async () => fakeOpfsRoot({ [`${WORKING_PROJECT}/library.json`]: JSON.stringify({ title: "Mine", exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: [] }] }) }) } });
  expect([...(await HOME.readLiveTree())!.slugs]).toEqual(["a"]);
  expect(createOpenLibrary(HOME).keptIn).toBe("browser");
  expect(loaded).toHaveBeenCalled();
});
