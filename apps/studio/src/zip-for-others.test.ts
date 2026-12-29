// One .archie.zip for others, to put on a website: made with `presentOnly`, and without the originals. What a working
// copy has more must be in no file of it, and it must open in Studio and in
// the reader (packages/reader/src/published.test.ts). No window offers it yet; when one does, this has to go through that way out, as hidden-item-copies.test.ts does.
import { beforeEach, expect, it, vi } from "vitest";
import {
  MemoryFilesystem, ZipFilesystem, appendDelete, appendEdit, appendNew, asClientId, asExhibitId, asLibraryId, asObjectId, collectFiles, publicLibrary, publishLibrary,
  type AObject, type Filesystem, type Library, type PublishOptions,
} from "@render/core";
import { makeCtx } from "./fake-ingest-context.js";
import { createIngestFlows } from "./ingest-flows.js";
import { forgetLibraryForTests } from "./open-library.js";
import { resetSaveQueueForTests } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";
import { loadLibraryMeta } from "./store.js";

const me = asClientId("Ada"), at = (id: string) => `https://archie.demo/plates/canvas/${id}`;
const text = (value: string) => ({ type: "TextualBody" as const, value });
const item = (id: string, more: Partial<AObject> = {}): AObject => ({ id: asObjectId(id), source: `/assets/${id}.jpg`, thumbnail: `/assets-thumb/${id}.jpg`, originalName: `${id} as it came.tif`, label: `Item ${id}`, width: 10, height: 10, ...more });
const library: Library = { id: asLibraryId("lib"), title: "L", exhibits: [{ id: asExhibitId("ex"), slug: "plates", title: "Plates", objects: [item("HIDDEN", { hidden: true }), item("o1")], sections: [{ id: "s", title: "About it", objectId: "HIDDEN", prose: "Words that stay" }] }] };
const old = appendNew([], { target: at("o1"), body: text("OLD-WORDING"), lastEditor: me, now: 1 });
const now = appendEdit(old.log, old.record.logicalId, { body: text("The note as it is now"), lastEditor: me });
const gone = appendNew(now.log, { target: at("o1"), body: text("DELETED-NOTE"), lastEditor: me, now: 3 });
const log = appendNew(appendDelete(gone.log, gone.record.logicalId, { lastEditor: me }).log, { target: at("HIDDEN"), body: text("On the HIDDEN one"), lastEditor: me, now: 5 }).log;

const bytes = (kind: string) => async (_slug: string, name: string) => new Blob([`${kind} ${name}`]);
const zip = async (forOthers: boolean): Promise<File> => {
  const fs = new ZipFilesystem(), opts: PublishOptions = { baseUrl: "", getAsset: bytes("picture"), getThumbnail: bytes("thumbnail") };
  // `publishLibrary` is to call `publicLibrary` itself: then this is one line. It waits for site.ts.
  const shown = publicLibrary(library, () => log);
  await (forOthers ? publishLibrary(fs, shown.library, shown.getLog, { ...opts, presentOnly: true }) : publishLibrary(fs, library, () => log, { ...opts, getOriginal: bytes("ORIGINAL-FILE") }));
  return new File([fs.toZip() as Uint8Array<ArrayBuffer>], "l.archie.zip");
};
const all = async (fs: Filesystem) => Object.entries(await collectFiles(await fs.root())).map(([path, c]) => `${path}\n${"text" in c ? c.text : Buffer.from(c.base64, "base64").toString("latin1")}`).join("\n");
const inFiles = async (file: File) => all(ZipFilesystem.fromZip(new Uint8Array(await file.arrayBuffer())));
const NOT_FOR_OTHERS = ["HIDDEN", "OLD-WORDING", "DELETED-NOTE", "ORIGINAL-FILE", "assets-original", " as it came.tif"];

let disk: MemoryFilesystem;
beforeEach(() => {
  stubLocalStorage();
  vi.stubGlobal("window", { confirm: () => true, alert: (m: string) => { throw new Error(m); } });
  for (const level of ["warn", "info"] as const) vi.spyOn(console, level).mockImplementation(() => {});
  resetSaveQueueForTests(); forgetLibraryForTests();
  stubStore(disk = new MemoryFilesystem());
});

it("has no hidden item, no earlier wording, no deleted note and no original file", async () => {
  const working = await inFiles(await zip(false)), forOthers = await inFiles(await zip(true));
  expect(NOT_FOR_OTHERS.filter((s) => !working.includes(s))).toEqual([]); // so this look can find each of them
  expect(NOT_FOR_OTHERS.filter((s) => forOthers.includes(s))).toEqual([]);
  expect(forOthers).toContain("The note as it is now");
});

it("opens in Studio, which then has nothing more either", async () => {
  await createIngestFlows(makeCtx().ctx).openZip(await zip(true));
  const [exhibit] = (await loadLibraryMeta())!.exhibits, stored = await all(disk);
  expect(exhibit!.objects.map((o) => o.label)).toEqual(["Item o1"]);
  expect(exhibit!.sections!.map((s) => [s.title, s.prose])).toEqual([["About it", "Words that stay"]]);
  expect(stored).toContain("The note as it is now");
  expect(stored).toContain("picture o1.jpg");
  expect(NOT_FOR_OTHERS.filter((s) => stored.includes(s))).toEqual([]);
});
