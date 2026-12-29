// A photo with a "turn me" tag is stored turned, as a JPEG, beside its untouched original. The pixels are
// checked in e2e/import-decodes.spec.ts, because this environment has no image decoder.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createIngestFlows } from "./ingest-flows.js";
import { makeCtx } from "./fake-ingest-context.js";
import { bakeDisplayMaster, downscaleIfNeeded, type BakeOptions } from "./bake.js";

const written: { dir: string; name: string; blob: Blob }[] = [];
vi.mock("./store.js", async (importOriginal) => {
  const into = (dir: string) => async (_slug: string, name: string, blob: Blob) => { written.push({ dir, name: name.replace(/^[^-]+-/, ""), blob }); };
  return { ...(await importOriginal<typeof import("./store.js")>()), saveAssetFile: into("assets"), saveOriginalFile: into("original"), saveThumbFile: into("thumb") };
});
vi.mock("./bake.js", () => ({
  bakeDisplayMaster: vi.fn(async (_file: Blob, { mime = "image/png" }: BakeOptions) => ({ blob: new Blob(["turned"], { type: mime }), width: 30, height: 40, thumb: new Blob(["small"], { type: mime }) })),
  downscaleIfNeeded: vi.fn(async (file: Blob) => ({ blob: file, width: 40, height: 30, thumb: null })),
  bakeThumbnail: vi.fn(async () => null),
}));

/** The first bytes of a JPEG: only Orientation = 6, turn 90° clockwise. */
const TURN_ME = Uint8Array.from("ffd8ffe1002245786966000049492a0008000000010012010300010000000600000000000000".match(/../g)!, (h) => parseInt(h, 16));

async function add(file: File) {
  const { ctx, exhibits } = makeCtx();
  await ctx.newExhibit("T");
  await createIngestFlows(ctx).addFiles([file]);
  return exhibits[0]!.objects[0]!;
}
beforeEach(() => { written.length = 0; vi.clearAllMocks(); });

describe("a photo with a turn tag", () => {
  it.each([
    ["phone.jpg", "image/jpeg"],
    ["phone.jpeg", "image/jpeg"],
    ["phone.PNG", "image/png"], // a JPEG with a wrong name: the bytes decide
    ["phone", "image/webp"],
  ])("%s (%s) is stored as a JPEG, beside the untouched original", async (name, type) => {
    const file = new File([TURN_ME], name, { type });
    const object = await add(file);

    expect(vi.mocked(bakeDisplayMaster).mock.calls[0]![1]).toMatchObject({ mime: "image/jpeg", quality: 0.95 });
    expect(written.map((w) => [w.dir, w.name, w.blob.type])).toEqual([
      ["original", name, type],
      ["assets", "phone.jpg", "image/jpeg"],
      ["thumb", "phone.jpg", "image/jpeg"],
    ]);
    expect(new Uint8Array(await written[0]!.blob.arrayBuffer())).toEqual(TURN_ME);
    expect(object).toMatchObject({ source: expect.stringMatching(/^\/assets\/.*-phone\.jpg$/), width: 30, height: 40, provenance: { exifOrientation: 6 } });
  });

  it("a photo without the tag keeps its own bytes and name", async () => {
    const file = new File([new Uint8Array([1])], "scan.png", { type: "image/png" });
    await add(file);
    expect(bakeDisplayMaster).not.toHaveBeenCalled();
    expect(downscaleIfNeeded).toHaveBeenCalledOnce();
    expect(written.map((w) => [w.dir, w.name])).toEqual([["assets", "scan.png"]]);
    expect(written[0]!.blob).toBe(file);
  });
});

// The browser's store takes a name of any length, and a disk 255 bytes: a linked folder, or a website, could not be written.
describe("a file with a very long name", () => {
  it.each([
    ["a".repeat(246), ".jpg", "image/jpeg", TURN_ME, ".jpg"],
    ["\u0416".repeat(120), ".tar.JPEG", "image/jpeg", new Uint8Array([1]), ".JPEG"],
    ["b".repeat(246), ".mp4", "video/mp4", new Uint8Array([1]), ".mp4"],
    ["c".repeat(120) + "." + "d".repeat(120), "", "image/png", new Uint8Array([1]), ""],
  ])("is stored under a shorter one, and keeps its ending and its title (%#)", async (stem, ending, type, bytes, end) => {
    const object = await add(new File([bytes], stem + ending, { type }));
    const names = [object.source.slice("/assets/".length), ...(object.provenance ? [object.provenance.originalName] : [])];
    for (const name of names) {
      // Room for what is put around it later: an id by a move, a part of one by a turn, and an ending by a copy or a disk.
      expect(name.length).toBeLessThanOrEqual(26 + 1 + 100 + 11);
      expect(name.startsWith(`${object.id}-`) && name.endsWith(end)).toBe(true);
    }
    expect(object.label).toBe((stem + ending).replace(/\.[^.]+$/, ""));
  });
  it("two of them that begin the same are two files", async () => {
    const [one, two] = [await add(new File([new Uint8Array([1])], `${"a".repeat(240)}1.png`, { type: "image/png" })), await add(new File([new Uint8Array([1])], `${"a".repeat(240)}2.png`, { type: "image/png" }))];
    expect(one.source).not.toBe(two.source);
  });
});
