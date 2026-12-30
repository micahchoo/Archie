import { describe, expect, it } from "vitest";
import { AnnotationSession, asClientId } from "@render/core";
import { captionsToAdd } from "./caption-import.js";

const SOURCE = "urn:recording";
const cue = (n: number, text: string) => `00:00:0${n}.000 --> 00:00:0${n + 1}.000\n${text}\n`;
const FILE = `WEBVTT\n\n${cue(1, "One")}\n${cue(3, "Two")}\n${cue(5, "Three")}`;

/** The recording after these files came in, one after the other, and what was said of each. */
function add(...files: string[]) {
  const session = new AnnotationSession(asClientId("me"));
  const said = files.map((file) => {
    const { notes, said } = captionsToAdd(file, session.notes(), SOURCE);
    for (const n of notes) session.createNote(n);
    return said;
  });
  return { said, count: session.notes().length };
}

describe("a caption file that comes in", () => {
  it("names the line of each caption that it cannot read", () => {
    const one = `WEBVTT\n\n${cue(1, "One")}\n00:00:05.000 -> 00:00:03.000\nTwo\n\n${cue(7, "Three")}`;
    expect(add(one)).toEqual({ count: 2, said: ["Added 2 notes from your captions. 1 caption was left out, because its time is not right: line 6."] });
    const three = `WEBVTT\n\n${cue(1, "One")}\n00:00:05.000 --> 00:00:03.000\nIt ends first\n\n2\n00:00:xx --> 00:00:09.000\nNo number\n\n00:09 00:10\nNo arrow\n`;
    expect(add(three).said).toEqual(["Added 1 note from your captions. 3 captions were left out, because their times are not right: lines 6, 10 and 13."]);
  });

  it("names the first of many lines", () => {
    const bad = Array.from({ length: 9 }, () => "00:01 -> 00:02\nx\n").join("\n");
    expect(add(`WEBVTT\n\n${cue(1, "One")}\n${bad}`).said[0]).toMatch(/9 captions were left out, .*: lines 6, 9, 12, 15, 18 and 4 more\.$/);
  });

  it("does not count what the format allows beside captions", () => {
    const file = `\uFEFFWEBVTT - A talk\nLanguage: en\n\nNOTE made by hand\n\nSTYLE\n::cue { color: red }\n\nREGION\nid:a\n\n1\n${cue(1, "One")}\n\n\n${cue(3, "Two")}`;
    expect(add(file)).toEqual({ count: 2, said: ["Added 2 notes from your captions."] });
  });

  it("adds a caption that is here already no second time, and says so", () => {
    expect(add(FILE, FILE)).toEqual({ count: 3, said: ["Added 3 notes from your captions.", "These 3 captions are here already. Nothing was added."] });
    expect(add(`WEBVTT\n\n${cue(1, "One")}`, `WEBVTT\n\n${cue(1, "One")}`).said[1]).toBe("This caption is here already. Nothing was added.");
    expect(add(`WEBVTT\n\n${cue(1, "One")}`, FILE)).toEqual({ count: 3, said: ["Added 1 note from your captions.", "Added 2 notes from your captions. 1 was here already."] });
    expect(add(FILE, `WEBVTT\n\n${cue(1, "Un")}`).count).toBe(4); // other words at the same time: a translation, perhaps
  });

  it("says nothing of a file without any caption, for the page has its own words for that", () => {
    expect(add("Dear all,\n\nsee you at noon.\n")).toEqual({ count: 0, said: [null] });
  });
});
