// The desktop app keeps its library in a folder on disk, at the root of that folder. The store modules are
// real here, over real files; only the native bridge is another one.
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, it, vi } from "vitest";
import { AnnotationSession, asClientId } from "@render/core";
import { NodeFilesystem } from "@render/core/node";

const h = vi.hoisted(() => ({ folder: "" }));
h.folder = mkdtempSync(join(tmpdir(), "archie-desktop-"));
vi.mock("./tauri-fs.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./tauri-fs.js")>()),
  isTauri: () => true,
  defaultLibraryRoot: async () => h.folder,
  makeTauriFilesystem: async (root: string) => new NodeFilesystem(root),
}));

import { createIngestFlows } from "./ingest-flows.js";
import { replaceCtx } from "./fake-ingest-context.js";
import { removeOldLibraries } from "./library-swap.js";
import { forgetLibraryForTests } from "./open-library.js";
import { loadLibraryMeta, migrateResidentStoreIds, openExhibitAnnotationsDir, readAssetBlob, saveLibraryMeta } from "./store.js";

const source = mkdtempSync(join(tmpdir(), "archie-opened-"));
afterAll(() => { for (const dir of [h.folder, source]) rmSync(dir, { recursive: true, force: true }); });

it("a library opened in the desktop app is whole after a restart, and files that are not Archie's stay", async () => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  const alice = asClientId("alice");
  const note = (value: string) => { const s = new AnnotationSession(alice); s.createNote({ target: "https://example.org/canvas/1", body: { type: "TextualBody", value } }); return s; };
  const exhibit = { id: "x", slug: "x", title: "X", objects: [] };
  await saveLibraryMeta({ title: "Old", exhibits: [exhibit] });
  await note("old").save((await openExhibitAnnotationsDir("x"))!);
  await migrateResidentStoreIds();
  writeFileSync(join(h.folder, "migrated.json"), "{}"); // without it the next start copies an older library in here
  writeFileSync(join(h.folder, "my own notes.txt"), "keep");

  mkdirSync(join(source, "x", "assets"), { recursive: true });
  writeFileSync(join(source, "x", "assets", "m.png"), "image bytes"); // the file backends give a File that is not read yet
  await createIngestFlows(replaceCtx()).replaceProjectFrom({ library: { id: "lib", title: "New", exhibits: [exhibit] }, logs: { x: note("new").entries } } as never, new NodeFilesystem(source));
  await saveLibraryMeta({ ...(await loadLibraryMeta())!, summary: "edited after" }); // the folder's own token still fits
  forgetLibraryForTests(); // a new start
  await removeOldLibraries();

  expect(await loadLibraryMeta()).toMatchObject({ title: "New", summary: "edited after" });
  expect((await AnnotationSession.load((await openExhibitAnnotationsDir("x"))!, alice)).notes().map((n) => (n.body as { value: string }).value)).toEqual(["new"]);
  expect(await (await readAssetBlob("x", "m.png"))!.text()).toBe("image bytes");
  expect(readdirSync(h.folder).sort()).toEqual([".archie-mirror.json", "id-scheme.json", expect.stringMatching(/^lib-/), "migrated.json", "my own notes.txt"]);
});
