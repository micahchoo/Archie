import { expect, it } from "vitest";
import { recordingFailed } from "./recording-failed.js";

const desktopFile = "asset://localhost/%2Flibrary%2Ffilm.mp4";

it("does not say that a recording is damaged, because nobody knows that", () => {
  expect(recordingFailed(false, "blob:x")).toMatch(/may be missing or damaged/);
  expect(recordingFailed(true, desktopFile)).not.toMatch(/damaged|missing/);
});

it("on the desktop says that the file is still there and where it plays, and does not advise to add it again", () => {
  expect(recordingFailed(true, desktopFile)).toMatch(/still in your library.*web browser.*Flatpak/);
  for (const source of [desktopFile, "/assets/film.mp4"]) expect(recordingFailed(true, source)).not.toMatch(/Add media|again/);
});

it("does not say that a file is there when it was not found", () => {
  expect(recordingFailed(true, "/assets/film.mp4")).toMatch(/could not find/);
});
