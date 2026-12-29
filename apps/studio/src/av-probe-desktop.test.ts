// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { probeAvFile } from "./av-probe.js";

afterEach(() => {
  Reflect.deleteProperty(window, "__TAURI_INTERNALS__");
  vi.restoreAllMocks();
});

it("on the desktop keeps the player in the page while it takes the poster", async () => {
  // jsdom has neither of these.
  URL.createObjectURL = () => "blob:x";
  URL.revokeObjectURL = () => {};
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => {});
  Object.assign(window, { __TAURI_INTERNALS__: {} });
  const probe = probeAvFile(new Blob(["x"]), "video");
  const video = document.querySelector("video");
  expect(video).not.toBeNull();
  video!.dispatchEvent(new Event("error"));
  await probe;
  expect(document.querySelector("video")).toBeNull();
});

it("in a browser leaves the page alone", async () => {
  const made = vi.spyOn(document, "createElement");
  const probe = probeAvFile(new Blob(["x"]), "video");
  expect(document.querySelector("video")).toBeNull();
  (made.mock.results[0]!.value as HTMLElement).dispatchEvent(new Event("error"));
  await probe;
});
