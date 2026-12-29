import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { AnnotationSession, asClientId, importTranscript, parseCues } from "@render/core";
import { createUndoWire } from "./undo-wire.js";
import { captionFile, hasCaptions, saveCaptionFile } from "./caption-export.js";

const native = vi.hoisted(() => ({ on: false, path: null as string | null, asked: null as unknown, wrote: null as null | { path: string; text: string } }));
vi.mock("./tauri-fs.js", async (importOriginal) => ({ ...(await importOriginal<typeof import("./tauri-fs.js")>()), isTauri: () => native.on }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: async (o: unknown) => { native.asked = o; return native.path; } }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  writeFile: async (path: string, bytes: Uint8Array, { append = false } = {}) => { native.wrote = { path, text: (append ? native.wrote!.text : "") + new TextDecoder().decode(bytes) }; },
  stat: async () => ({ size: new TextEncoder().encode(native.wrote!.text).byteLength }),
  rename: async (from: string, to: string) => { if (native.wrote?.path === from) native.wrote.path = to; },
}));

const SOURCE = "https://ex.org/canvas/o1";
const VTT = "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nFirst line\n\n00:00:05.500 --> 00:00:07.250\nSecond line\nwrapped\n";

/** A session holding `VTT` as notes, behind the undo wire App reads through. */
function imported() {
  const session = new AnnotationSession(() => asClientId("me"));
  const wire = createUndoWire(() => session, () => {});
  for (const r of importTranscript([], VTT, { source: SOURCE, lastEditor: asClientId("me") })) {
    wire.createNote({ target: r.target, ...(r.body !== undefined ? { body: r.body } : {}), ...(r.motivation !== undefined ? { motivation: r.motivation } : {}) });
  }
  const idOf = (text: string) => wire.notes().find((n) => JSON.stringify(n.body).includes(text))!.logicalId;
  return { wire, idOf };
}
const of = (wire: ReturnType<typeof imported>["wire"], format: "vtt" | "srt") => captionFile(wire.notes(), { source: SOURCE, title: "Interview", format });

describe("captionFile", () => {
  it.each(["vtt", "srt"] as const)("gives back the imported cues as .%s", (format) => {
    const { wire } = imported();
    expect(parseCues(of(wire, format).text)).toEqual(parseCues(VTT));
  });

  it("carries a corrected cue's new text and leaves a deleted cue out", () => {
    const { wire, idOf } = imported();
    // The note form writes `commenting`; only the motivation still marks this as a caption.
    wire.editNote(idOf("First line"), { body: [{ type: "TextualBody", value: "First line, corrected", purpose: "commenting" }] });
    wire.deleteNote(idOf("Second line"));
    expect(parseCues(of(wire, "vtt").text)).toEqual([{ start: 1, end: 4, text: "First line, corrected" }]);
  });

  it("follows undo, so the file matches the notes on screen", () => {
    const { wire, idOf } = imported();
    wire.deleteNote(idOf("Second line"));
    wire.undo();
    expect(parseCues(of(wire, "srt").text)).toEqual(parseCues(VTT));
  });

  it("leaves out a marked moment that has no words yet", () => {
    const { wire, idOf } = imported();
    wire.editNote(idOf("First line"), { body: [{ type: "TextualBody", value: " ", purpose: "commenting" }] });
    expect(of(wire, "vtt").text).not.toContain("00:00:01.000");
  });

  it("names the file after the media item, without characters a file system refuses", () => {
    const name = (title: string) => captionFile([], { source: SOURCE, title, format: "srt" }).name;
    expect(name("Interview")).toBe("Interview.srt");
    expect(name("Tape 3/4: “Räga”")).toBe("Tape 3-4- “Räga”.srt");
    expect(name("clip.mp3")).toBe("clip.mp3.srt");
    expect(name("  ")).toBe("captions.srt");
  });
});

describe("hasCaptions", () => {
  it("is about this media item only", () => {
    const { wire, idOf } = imported();
    expect(hasCaptions(wire.notes(), SOURCE)).toBe(true);
    expect(hasCaptions(wire.notes(), "https://ex.org/canvas/o2")).toBe(false);
    wire.deleteNote(idOf("First line"));
    wire.deleteNote(idOf("Second line"));
    expect(hasCaptions(wire.notes(), SOURCE)).toBe(false);
  });
});

describe("saveCaptionFile on desktop, where the webview cannot download a blob", () => {
  beforeEach(() => { native.on = true; native.wrote = null; native.path = null; });
  afterEach(() => { native.on = false; });

  it("asks for a place, offers the caption extension, and writes the text there", async () => {
    native.path = "/home/me/Interview.vtt";
    await saveCaptionFile({ name: "Interview.vtt", text: "WEBVTT\n" });
    expect(native.asked).toMatchObject({ defaultPath: "Interview.vtt", filters: [{ extensions: ["vtt"] }] });
    expect(native.wrote).toEqual({ path: "/home/me/Interview.vtt", text: "WEBVTT\n" });
  });

  it("writes nothing when the dialog is dismissed", async () => {
    await saveCaptionFile({ name: "Interview.vtt", text: "WEBVTT\n" });
    expect(native.wrote).toBeNull();
  });
});
