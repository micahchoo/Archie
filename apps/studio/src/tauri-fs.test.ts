import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { ZipFilesystem, writeAllToHandle, type TauriWriteHandle } from "@render/core";
import { saveCaptionFile } from "./caption-export.js";
import { downloadHtml } from "./zip-save.js";
import { openTauriStreamingZipSave, saveTauriFile, fetchRemoteAsBlobUrl, fetchRemoteJson, makeTauriFilesystem, tauriFsBridge } from "./tauri-fs.js";

// The desktop write paths. The @tauri-apps plugins only exist inside the webview, so they're mocked at
// the module seam by a small disk: a test asserts the bytes that land on it, not which calls put them
// there. The real plugin adapter is verified in a real Tauri app.

const h = vi.hoisted(() => ({
  savePath: null as string | null,
  files: new Map<string, Uint8Array>(),
  /** Size of each body that crossed as raw bytes. */
  rawBodies: [] as number[],
  openReads: 0,
  /** Bytes that crossed through `FileHandle.write`, which sends each one as a decimal number in JSON text. */
  jsonBytes: 0,
  /** What the disk keeps of a body. It may keep part of it and then throw, as a full disk does. */
  keep: (body: Uint8Array): Uint8Array => body,
  /** A path that the app may not write. */
  refuse: (_path: string): boolean => false,
}));

vi.mock("@tauri-apps/plugin-dialog", () => ({
  save: async () => h.savePath,
}));
vi.mock("@tauri-apps/plugin-fs", () => {
  const append = (path: string, body: Uint8Array) => {
    const old = h.files.get(path)!;
    const next = new Uint8Array(old.byteLength + body.byteLength);
    next.set(old);
    next.set(body, old.byteLength);
    h.files.set(path, next);
  };
  const mustExist = (path: string) => {
    if (!h.files.has(path)) throw new Error(`No such file or directory: ${path}`);
  };
  return {
    writeFile: async (path: string, data: Uint8Array, options: { append?: boolean; create?: boolean } = {}) => {
      if (h.refuse(path)) throw new Error(`forbidden path: ${path}`);
      if (options.create === false) mustExist(path);
      if (!options.append || !h.files.has(path)) h.files.set(path, new Uint8Array(0));
      h.rawBodies.push(data.byteLength);
      append(path, h.keep(data));
    },
    SeekMode: { Start: 0 },
    open: async (path: string, options: { read?: boolean } = {}) => {
      if (options.read) { // as the plugin: it can give fewer bytes than asked, and null at the end
        mustExist(path);
        let at = 0;
        h.openReads++;
        return {
          seek: async (offset: number) => (at = offset),
          read: async (into: Uint8Array) => { const got = h.files.get(path)!.slice(at, at + Math.min(3, into.byteLength)); into.set(got); at += got.byteLength; return got.byteLength || null; },
          close: async () => { h.openReads--; },
        };
      }
      h.files.set(path, new Uint8Array(0));
      return {
        write: async (data: Uint8Array) => {
          h.jsonBytes += data.byteLength;
          if (h.files.has(path)) append(path, h.keep(data)); // a removed file still takes writes on POSIX
          return data.byteLength;
        },
        close: async () => {},
      };
    },
    stat: async (path: string) => { mustExist(path); return { size: h.files.get(path)!.byteLength }; },
    rename: async (from: string, to: string) => { mustExist(from); h.files.set(to, h.files.get(from)!); h.files.delete(from); },
    remove: async (path: string) => { mustExist(path); h.files.delete(path); },
    exists: async (path: string) => h.files.has(path),
    mkdir: async () => {},
    readFile: async (path: string) => { mustExist(path); return h.files.get(path)!; },
  };
});

// The native http bridge (Archie-fada). plugin-http only exists inside the webview, so it's mocked at the
// module seam; `http.resp` is the response the next `fetch` resolves to (set per test).
const http = vi.hoisted(() => ({
  resp: null as null | { ok: boolean; status: number; headers: Headers; json: () => Promise<unknown>; arrayBuffer: () => Promise<ArrayBuffer> },
}));
vi.mock("@tauri-apps/plugin-http", () => ({
  fetch: vi.fn(async (_url: string) => http.resp),
}));

it("reads a part of a file, also when the plugin gives it in pieces, and closes the file", async () => {
  h.files.set("/lib/a.jpg", Uint8Array.from({ length: 20 }, (_, i) => i));
  const bridge = await tauriFsBridge();
  expect([...await bridge.readPart("/lib/a.jpg", 12, 8)]).toEqual([12, 13, 14, 15, 16, 17, 18, 19]);
  expect([...await bridge.readPart("/lib/a.jpg", 18, 8)]).toEqual([18, 19]);
  expect(h.openReads).toBe(0);
});

const MiB = 1024 * 1024;

beforeEach(() => {
  h.savePath = null;
  h.files.clear();
  h.rawBodies = [];
  h.jsonBytes = 0;
  h.keep = (body) => body;
  h.refuse = () => false;
});

/** Bytes whose value depends on their position, so a lost, repeated or moved slice is seen. */
const patterned = (size: number): Uint8Array => {
  const words = new Uint32Array(Math.ceil(size / 4));
  for (let i = 0; i < words.length; i++) words[i] = Math.imul(i + 1, 2654435761);
  return new Uint8Array(words.buffer, 0, size);
};
const sameBytes = (a: Uint8Array | undefined, b: Uint8Array): boolean => a !== undefined && Buffer.compare(a, b) === 0;

/** A disk that fills up: it keeps `room` bytes in all, then fails in the middle of a body. */
const fullAfter = (room: number) => (body: Uint8Array): Uint8Array => {
  if (body.byteLength > room) throw new Error("No space left on device");
  room -= body.byteLength;
  return body;
};

describe("tauri bridge — open()", () => {
  const PATH = "/home/u/lib/plate.jpg";
  const writeThrough = async (bytes: Uint8Array): Promise<void> => {
    const fh = await (await tauriFsBridge()).open(PATH);
    await writeAllToHandle(fh, bytes);
    await fh.close();
  };

  for (const [label, size] of [
    ["an empty file", 0],
    ["a small file", 5],
    ["a file of exactly one slice", 4 * MiB],
    ["one byte more than a slice", 4 * MiB + 1],
    ["10 MiB", 10 * MiB],
  ] as const) {
    it(`sends ${label} as raw bytes, at most 4 MiB at a time`, async () => {
      const bytes = patterned(size);
      await writeThrough(bytes);
      expect(sameBytes(h.files.get(PATH), bytes)).toBe(true);
      expect(h.jsonBytes).toBe(0);
      expect(h.rawBodies.reduce((sum, n) => sum + n, 0)).toBe(size);
      expect(Math.max(...h.rawBodies)).toBeLessThanOrEqual(4 * MiB);
    });
  }

  it("replaces a longer file that was there", async () => {
    h.files.set(PATH, patterned(100));
    await writeThrough(patterned(8));
    expect(sameBytes(h.files.get(PATH), patterned(8))).toBe(true);
  });

  it("rejects at close when the disk holds fewer bytes than were sent", async () => {
    h.keep = (body) => body.subarray(0, Math.max(0, body.byteLength - 1));
    await expect(writeThrough(patterned(64))).rejects.toThrow(/63 of 64 bytes/);
  });

  it("rejects when the file is removed between two slices", async () => {
    const fh = await (await tauriFsBridge()).open(PATH);
    await fh.write(patterned(8));
    h.files.delete(PATH);
    await expect(fh.write(patterned(8))).rejects.toThrow(/No such file/);
    expect(h.files.has(PATH), "a late slice must not start a new, shorter file").toBe(false);
  });

  it("rejects when the file is removed before close", async () => {
    const fh = await (await tauriFsBridge()).open(PATH);
    await fh.write(patterned(8));
    h.files.delete(PATH);
    await expect(fh.close()).rejects.toThrow(/No such file/);
  });

  // The video sidecar closes in a `finally`, so an error from close would replace the real one.
  it("after a failed write, close does not hide the reason", async () => {
    h.keep = fullAfter(4);
    await expect((async () => {
      const fh = await (await tauriFsBridge()).open(PATH);
      try { await writeAllToHandle(fh, patterned(8)); } finally { h.files.set(PATH, patterned(3)); await fh.close(); }
    })()).rejects.toThrow(/No space left/);
  });
});

describe("a desktop save keeps the old file when the new one is not whole", () => {
  const save = async (bytes: Uint8Array): Promise<void> => {
    const root = await (await makeTauriFilesystem("/home/u/lib")).root();
    const w = await (await root.getFile("plate.jpg", { create: true })).writable();
    await w.write(new Blob([bytes as BlobPart]));
    await w.close();
  };
  const onDisk = () => [...h.files].map(([path, bytes]) => [path, bytes.byteLength]);

  for (const [label, keep, reason] of [
    ["the disk fills up", fullAfter(5 * MiB), /No space left/],
    ["bytes are lost without an error", (b: Uint8Array) => b.subarray(0, b.byteLength >> 1), /bytes/],
  ] as const) {
    it(label, async () => {
      await save(patterned(10));
      h.keep = keep;
      await expect(save(patterned(9 * MiB))).rejects.toThrow(reason);
      expect(onDisk()).toEqual([["/home/u/lib/plate.jpg", 10]]);
    });
  }
});

describe("tauri streaming zip — writeAllToHandle (POSIX partial-write loop)", () => {
  it("loops until a short-writing handle has committed every byte, in order", async () => {
    const committed: number[] = [];
    const fh: TauriWriteHandle = {
      write: async (d) => {
        const n = Math.min(d.byteLength, 3); // commit at most 3 bytes per call
        committed.push(...d.subarray(0, n));
        return n;
      },
      close: async () => {},
    };
    const chunk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    await writeAllToHandle(fh, chunk);
    expect(committed).toEqual([...chunk]); // all bytes, exactly once, in order
  });

  it("throws (instead of spinning) on a handle that makes no progress", async () => {
    const fh: TauriWriteHandle = { write: async () => 0, close: async () => {} };
    await expect(writeAllToHandle(fh, new Uint8Array(8))).rejects.toThrow(/no progress/i);
  });
});

describe("tauri streaming zip — openTauriStreamingZipSave", () => {
  it("returns null when the user cancels the save dialog", async () => {
    h.savePath = null;
    expect(await openTauriStreamingZipSave("lib.archie.zip")).toBeNull();
  });

  it("streams a publish into a valid archive at the picked path, as raw bytes", async () => {
    h.savePath = "/home/u/exports/lib.archie.zip";
    const target = (await openTauriStreamingZipSave("suggested.archie.zip"))!;
    expect(target.at).toEqual({ name: "lib.archie.zip", folder: "/home/u/exports" }); // what the dialog actually chose, not the suggestion

    const image = patterned(5 * MiB); // longer than one slice
    const root = await target.fs.root();
    const dir = await root.getDirectory("voynich", { create: true });
    const w1 = await (await dir.getFile("manifest.json", { create: true })).writable();
    await w1.write('{"type":"Manifest"}');
    await w1.close();
    const w2 = await (await (await dir.getDirectory("assets", { create: true })).getFile("f1.jpg", { create: true })).writable();
    await w2.write(image.slice().buffer);
    await w2.close();
    await target.finish();

    expect(h.jsonBytes).toBe(0);
    // The bytes on the disk reopen through the REAL open-side decoder.
    const reopened = await (await ZipFilesystem.fromZip(h.files.get(h.savePath)!).root()).getDirectory("voynich");
    const man = await (await reopened.getFile("manifest.json")).readable();
    expect(new TextDecoder().decode(new Uint8Array(man))).toBe('{"type":"Manifest"}');
    const f1 = new Uint8Array(await (await (await reopened.getDirectory("assets")).getFile("f1.jpg")).readable());
    expect(sameBytes(f1, image)).toBe(true);
  });

  it("finish rejects when the disk holds fewer bytes than were sent", async () => {
    h.savePath = "/home/u/exports/lib.archie.zip";
    const target = (await openTauriStreamingZipSave("x.archie.zip"))!;
    h.keep = (body) => body.subarray(0, Math.max(0, body.byteLength - 1));
    await expect(target.finish()).rejects.toThrow(/bytes/);
  });

  it("a save over an old file that does not end leaves the old one, and nothing else", async () => {
    h.savePath = "/home/u/exports/lib.archie.zip";
    const save = async () => {
      const target = (await openTauriStreamingZipSave("x.archie.zip"))!;
      const file = await (await target.fs.root()).getFile("archie.json", { create: true });
      const w = await file.writable();
      await w.write("{}");
      await w.close(); // the file is accepted before the disk has it, so only finish() can report the loss
      return target;
    };
    await (await save()).finish();
    const old = h.files.get(h.savePath)!;

    h.keep = fullAfter(old.byteLength - 1);
    const target = await save();
    await expect(target.finish()).rejects.toThrow("No space left on device");
    await target.abort();
    expect([...h.files]).toEqual([[h.savePath, old]]);
    h.keep = (body) => body;
    await (await save()).finish(); // and a good one takes its place
    expect([...h.files.keys()]).toEqual([h.savePath]);
    expect(h.files.get(h.savePath)).not.toBe(old);
  });

  // Archie asks "Save this file anyway?" when the file is chosen already.
  it("changes nothing on the disk before the first file, so a Cancel leaves all as it was", async () => {
    h.savePath = "/home/u/exports/lib.archie.zip";
    const old = patterned(10);
    h.files.set(h.savePath, old);
    const target = (await openTauriStreamingZipSave("x.archie.zip"))!;
    expect([...h.files]).toEqual([[h.savePath, old]]);
    await target.abort();
    expect([...h.files]).toEqual([[h.savePath, old]]);
  });

  it("outside the folders that Archie may write, it saves into the chosen file itself", async () => {
    h.savePath = "/media/stick/lib.archie.zip";
    h.refuse = (path) => path !== h.savePath;
    const target = (await openTauriStreamingZipSave("x.archie.zip"))!;
    await target.finish();
    expect([...h.files.keys()]).toEqual([h.savePath]);
  });

  it("does not turn to the old file when the new one cannot be begun", async () => {
    h.savePath = "/home/u/exports/lib.archie.zip";
    const old = patterned(10);
    h.files.set(h.savePath, old);
    h.keep = (body) => { if (h.files.size > 1) throw new Error("No space left on device"); return body; };
    await expect(saveTauriFile("lib.archie.zip", patterned(5))).rejects.toThrow("No space left on device");
    expect(h.files.get(h.savePath)).toBe(old);
  });

  it("a deposit that the disk has no room for leaves the old file", async () => {
    h.savePath = "/home/u/exports/bag.zip";
    const old = patterned(10);
    h.files.set(h.savePath, old);
    h.keep = fullAfter(20);
    await expect(saveTauriFile("bag.zip", patterned(30))).rejects.toThrow("No space left on device");
    expect([...h.files]).toEqual([[h.savePath, old]]);
  });

  it.each([
    ["the file to read", "/home/u/exports/lib.html", () => downloadHtml("<p>A long page</p>", "lib")],
    ["captions", "/home/u/exports/talk.vtt", () => saveCaptionFile({ name: "talk.vtt", text: "WEBVTT\n\nA long text" })],
  ])("%s: a Cancel and a full disk leave the old file", async (_, path, save) => {
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    try {
      const old = patterned(10);
      h.files.set(path, old);
      h.savePath = null;
      await save();
      expect([...h.files]).toEqual([[path, old]]);
      h.savePath = path;
      h.keep = fullAfter(4);
      await expect(save()).rejects.toThrow("No space left on device");
      expect([...h.files]).toEqual([[path, old]]);
      h.keep = (body) => body;
      await save();
      expect([...h.files.keys()]).toEqual([path]);
      expect(h.files.get(path)).not.toEqual(old);
    } finally { vi.unstubAllGlobals(); }
  });
});

// The native http bridge — the CORS/redirect escape hatch (Archie-fada). The plugin adapter is verified in
// the packaged app; these pin the ok/!ok contract and (for JSON) that the parsed value is returned as-is,
// which is what @render/mount hands OSD as a data tile source.
describe("tauri native http — fetchRemoteJson", () => {
  beforeEach(() => { http.resp = null; });
  afterEach(() => { http.resp = null; });

  it("returns the parsed JSON document on a 2xx (an IIIF info.json)", async () => {
    const info = { "@context": "http://iiif.io/api/image/2/context.json", "@id": "https://host/iiif/x", width: 4000, height: 3000 };
    http.resp = { ok: true, status: 200, headers: new Headers(), json: async () => info, arrayBuffer: async () => new ArrayBuffer(0) };
    expect(await fetchRemoteJson("https://host/iiif/x/info.json")).toEqual(info);
  });

  it("throws HTTP <status> on a non-ok response (no silent empty)", async () => {
    http.resp = { ok: false, status: 404, headers: new Headers(), json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    await expect(fetchRemoteJson("https://host/gone/info.json")).rejects.toThrow(/HTTP 404/);
  });
});

describe("tauri native http — fetchRemoteAsBlobUrl", () => {
  const origCreate = (globalThis.URL as { createObjectURL?: unknown }).createObjectURL;
  beforeEach(() => {
    http.resp = null;
    // Capture the Blob's declared type so we can assert the response content-type is carried onto it.
    (globalThis.URL as { createObjectURL?: unknown }).createObjectURL = vi.fn((b: Blob) => `blob:type=${b.type}`);
  });
  afterEach(() => {
    http.resp = null;
    (globalThis.URL as { createObjectURL?: unknown }).createObjectURL = origCreate;
  });

  it("wraps the fetched bytes in a same-origin blob: URL carrying the response content-type", async () => {
    http.resp = { ok: true, status: 200, headers: new Headers({ "content-type": "image/png" }), json: async () => ({}), arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
    expect(await fetchRemoteAsBlobUrl("https://host/pic.png")).toBe("blob:type=image/png");
  });

  it("throws HTTP <status> on a non-ok response", async () => {
    http.resp = { ok: false, status: 502, headers: new Headers(), json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
    await expect(fetchRemoteAsBlobUrl("https://host/x")).rejects.toThrow(/HTTP 502/);
  });
});
