// The desktop backend gives a File without bytes of its own (fs/lazy-file.ts). A blob: URL made from that File
// is empty, so there the bytes must be read first. The backend is the real one, over a map in place of the disk.
import { expect, it, vi } from "vitest";
import { TauriFilesystem, type TauriFsBridge } from "@render/core";

const { bridge } = vi.hoisted(() => {
  const files = new Map<string, Uint8Array>();
  const under = (path: string) => [...files.keys()].filter((f) => f.startsWith(`${path}/`));
  const no = async (): Promise<never> => { throw new Error("not used here"); };
  const bridge = {
    readFile: async (p) => files.get(p)!,
    writeFile: async (p, data) => { files.set(p, data); },
    open: async (p) => ({
      write: async (data: Uint8Array) => { files.set(p, new Uint8Array([...(files.get(p) ?? []), ...data])); return data.length; },
      close: async () => {},
    }),
    rename: async (from, to) => { files.set(to, files.get(from)!); files.delete(from); },
    mkdir: async () => {},
    readDir: async () => [],
    readPart: async (p, from, length) => files.get(p)!.slice(from, from + length),
    remove: no,
    exists: async (p) => files.has(p) || under(p).length > 0,
    stat: async (p) => ({ size: files.get(p)!.length }),
    resolveUrl: (p) => `asset://localhost${p}`,
  } satisfies TauriFsBridge;
  return { bridge };
});
vi.mock("./tauri-fs.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tauri-fs.js")>()),
  isTauri: () => true,
  defaultLibraryRoot: async () => "/library",
  makeTauriFilesystem: async (root: string) => new TauriFilesystem(bridge, root),
}));

import { readAssetUrl, readThumbUrl } from "./asset-store.js";
import { saveAssetFile, saveThumbFile } from "./media-files.js";

it.each([
  ["a full-size file", saveAssetFile, readAssetUrl],
  ["a thumbnail", saveThumbFile, readThumbUrl],
])("on the desktop the URL of %s holds all of its bytes", async (_, save, read) => {
  await save("ex", "a.jpg", new Blob(["all the bytes"]));
  const create = vi.spyOn(URL, "createObjectURL");
  const url = await read("ex", "a.jpg");
  expect(url).toMatch(/^blob:/);
  expect(await (create.mock.calls[0]![0] as Blob).text()).toBe("all the bytes");
  URL.revokeObjectURL(url!);
  create.mockRestore();
});
