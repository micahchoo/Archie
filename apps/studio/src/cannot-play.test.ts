import { expect, it } from "vitest";
import { cannotPlay, didNotPlay, playsNowhere } from "./cannot-play.js";

it("knows the films that no browser plays by the file that goes out", () => {
  expect(["a.mpg", "a.MPEG", "a.avi", "a.wmv"].every(playsNowhere)).toBe(true);
  expect(["a.mp4", "a.mov", "a.webm", "a.mkv", "a.mp3", "mpg.jpg"].some(playsNowhere)).toBe(false);
});
it("names them, and says what to do", () => {
  expect(cannotPlay([])).toBeNull();
  expect(cannotPlay(["Procession 1962"])).toEqual({
    heading: "Visitors can't play “Procession 1962”",
    what: "No browser plays this kind of file. Make an MP4 of it (MP3 for sound) with a free program such as HandBrake or VLC. Then add that to your exhibit, and delete this one.",
  });
  expect(cannotPlay(["a", "b", "c", "d"])!.heading).toBe("Visitors can't play “a”, “b”, “c” and 1 more");
});
it("says only what is known of a recording that this browser refused", () => {
  expect(didNotPlay([])).toBeNull();
  expect(didNotPlay(["a.mp4", "b.mp4"], true)).toContain("The files are damaged, or this app cannot play their kind.");
  expect(didNotPlay(["talk.mp3"])).toBe("Archie could not play “talk.mp3”. The file is damaged, or this browser cannot play its kind. It was added; try it before you publish.");
});
