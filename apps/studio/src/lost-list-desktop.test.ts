// The desktop app keeps the library in a folder on the disk. A damaged list there stops the start as in a browser.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { TauriFilesystem } from "@render/core";
import { diskBridge } from "./fake-tauri-disk.js";
import { examplesOf } from "./stub-examples.js";

// Each start loads the store's modules again, and in a full run these wait behind the modules of all other tests.
vi.setConfig({ testTimeout: 20_000, hookTimeout: 20_000 });

const h = vi.hoisted(() => ({ folder: "" }));
vi.mock("./tauri-fs.js", async (original) => ({
  ...(await original<typeof import("./tauri-fs.js")>()),
  isTauri: () => true,
  defaultLibraryRoot: async () => h.folder,
  makeTauriFilesystem: async (root: string) => new TauriFilesystem(diskBridge(), root),
}));
const made: string[] = [];
afterAll(() => { for (const dir of made) rmSync(dir, { recursive: true, force: true }); });

const EXAMPLE = { id: "ex-example", slug: "example", title: "Example", seedVersion: 1, objects: [] };
const WHOLE = JSON.stringify({ title: "Mine", exhibits: [EXAMPLE, { id: "ex-mine", slug: "mine", title: "Mine", objects: [] }] });
const files = () => Object.fromEntries((readdirSync(h.folder, { recursive: true }) as string[]).sort()
  .filter((path) => statSync(join(h.folder, path)).isFile()).map((path) => [path, readFileSync(join(h.folder, path), "utf8")]));

let session: Map<string, string>;
/** A new process: nothing is in memory. */
async function start() {
  vi.resetModules();
  const boot = await import("./library-boot.js"), { saveLibraryMeta } = await import("./store.js");
  let shown: { title?: string; exhibits: { slug: string }[] } = { exhibits: [EXAMPLE] }, saves = 0;
  const said = await boot.bootLibrary({ examples: examplesOf(EXAMPLE), install: (meta) => { shown = meta; }, persist: async () => { saves++; await saveLibraryMeta(shown as never); } });
  return { said, shown, saves, startWith: boot.startWith };
}

beforeEach(() => {
  h.folder = mkdtempSync(join(tmpdir(), "archie-lost-list-"));
  made.push(h.folder);
  session = new Map();
  vi.stubGlobal("sessionStorage", { getItem: (k: string) => session.get(k) ?? null, setItem: (k: string, v: string) => void session.set(k, v), removeItem: (k: string) => void session.delete(k) });
  for (const level of ["warn", "error", "info"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  mkdirSync(join(h.folder, "exhibits/mine/assets"), { recursive: true });
  writeFileSync(join(h.folder, "exhibits/mine/assets/m.png"), "picture");
  writeFileSync(join(h.folder, "id-scheme.json"), '{"idScheme":2}');
  writeFileSync(join(h.folder, ".archie-mirror.json"), '{"v":1,"token":"t"}');
});

it.each([["empty", ""], ["torn", WHOLE.slice(0, 40)], ["absent", null]])("a list that is %s: nothing in the folder changes, a repair opens it, and a new list keeps all files", async (_how, list) => {
  if (list !== null) writeFileSync(join(h.folder, "library.json"), list);
  const before = files();
  const { said, saves, startWith } = await start();
  expect(said).toMatchObject({ message: expect.stringMatching(/library folder on this computer\. Do not delete that folder/), mayStartNew: true });
  expect(saves).toBe(0);
  expect(files()).toEqual(before);

  writeFileSync(join(h.folder, "library.json"), WHOLE); // from a backup
  expect(await start()).toMatchObject({ said: null, shown: { title: "Mine" }, saves: 0 });

  if (list === null) rmSync(join(h.folder, "library.json")); else writeFileSync(join(h.folder, "library.json"), list);
  startWith("new");
  expect(await start()).toMatchObject({ said: null, saves: 1 });
  expect(files()).toMatchObject({ "exhibits/mine/assets/m.png": "picture", "library.json.corrupt": list ?? "" });
});

it("a first start of the desktop app, with only the files of the system in the folder, starts as always", async () => {
  rmSync(join(h.folder, "exhibits"), { recursive: true });
  rmSync(join(h.folder, "id-scheme.json"));
  writeFileSync(join(h.folder, ".DS_Store"), "x");
  expect(await start()).toMatchObject({ said: null, saves: 1 });
  expect(Object.keys(files())).not.toContain("library.json.corrupt");
});
