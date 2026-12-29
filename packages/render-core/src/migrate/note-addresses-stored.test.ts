// The notes of a library that an earlier Archie opened from a website are at the address of that site. The next start
// brings the stored log to the address that Studio uses.
import { expect, it } from "vitest";
import { MemoryFilesystem } from "../fs/memory.js";
import type { Filesystem, FsDirectory } from "../fs/seam.js";
import { AnnotationSession } from "../session/session.js";
import { readAnnotationsReport } from "../spine/persist.js";
import { writeJson } from "../spine/page-store.js";
import { asClientId } from "../wadm/brand.js";
import { migrateLibraryObjectIds } from "./object-ids.js";

const SITE = "https://mill.example/lib/", HERE = "https://archie.demo/", GONE = `${SITE}map/canvas/gone`;
const ITEMS = { map: ["ex-map.o1", "ex-map.o2"], sample: ["ex-sample.o1"] };
const text = (value: string) => ({ type: "TextualBody" as const, value });

async function notesDir(fs: Filesystem, slug: string): Promise<FsDirectory> {
  let dir = await fs.root();
  if (slug !== "sample") dir = await (await dir.getDirectory("exhibits", { create: true })).getDirectory(slug, { create: true });
  return dir.getDirectory("annotations", { create: true });
}
const stored = async (fs: Filesystem) => Promise.all(Object.keys(ITEMS).map(async (slug) => (await readAnnotationsReport(await notesDir(fs, slug), "working")).log));

/** What an earlier Archie stored: notes from the site, one of them edited and one deleted, and a note made since. */
async function openedBefore(marker: unknown = { idScheme: 2 }): Promise<MemoryFilesystem> {
  const fs = new MemoryFilesystem();
  for (const [slug, ids] of Object.entries(ITEMS)) {
    const s = new AnnotationSession(asClientId("ann"));
    for (const id of ids) {
      s.editNote(s.createNote({ target: `${SITE}${slug}/canvas/${id}`, body: text("one") }), { body: text("two") });
      s.deleteNote(s.createNote({ target: `${SITE}${slug}/canvas/${id}` }));
      s.createNote({ target: `${HERE}${slug}/canvas/${id}` });
    }
    s.createNote({ target: GONE });
    await s.save(await notesDir(fs, slug), { baseUrl: HERE });
  }
  await writeJson(await fs.root(), "library.json", { exhibits: Object.entries(ITEMS).map(([slug, ids]) => ({ id: `ex-${slug}`, slug, objects: ids.map((id) => ({ id })) })) });
  if (marker) await writeJson(await fs.root(), "id-scheme.json", marker);
  return fs;
}
/** `fs`, which asks `on` before each write that ends. */
function watched(fs: Filesystem, on: (path: string) => void): Filesystem {
  const watch = (dir: FsDirectory, at: string): FsDirectory => ({
    entries: () => dir.entries(), remove: (name) => dir.remove(name),
    getDirectory: async (name, o) => watch(await dir.getDirectory(name, o), `${at}${name}/`),
    getFile: async (name, o) => {
      const file = await dir.getFile(name, o);
      return { readable: () => file.readable(), getFile: () => file.getFile(), size: () => file.size(),
        writable: async () => { const w = await file.writable(); return { write: (data) => w.write(data), close: async () => { on(at + name); await w.close(); } }; } };
    },
  });
  return { root: async () => watch(await fs.root(), "") };
}
const start = (fs: Filesystem, more = {}) => migrateLibraryObjectIds(fs, { projectAtRoot: true, ...more });
const wanted = (logs: Awaited<ReturnType<typeof stored>>) => logs.map((log) => log.map((r) => ({ ...r, target: r.target === GONE ? GONE : (r.target as string).replace(SITE, HERE) })));

it("brings each version and each deleted note to the working address, and keeps the rest", async () => {
  const fs = await openedBefore(), before = await stored(fs);
  await start(fs);
  expect(await stored(fs)).toEqual(wanted(before));
});

it("a second start looks at no page again", async () => {
  const fs = await openedBefore();
  await start(fs);
  const writes: string[] = [];
  expect(await start(watched(fs, (path) => writes.push(path)))).toMatchObject({ migrated: false });
  expect(writes).toEqual([]);
});

it("a tab that may not write changes nothing", async () => {
  const fs = await openedBefore(), before = await stored(fs), writes: string[] = [];
  await start(watched(fs, (path) => writes.push(path)), { checkOnly: true });
  expect([await stored(fs), writes]).toEqual([before, []]);
});

it.each([["with the present ids", { idScheme: 2 }], ["from before the present ids", null]])("stopped at any write, the next start does the rest: a library %s", async (_name, marker) => {
  const writes: string[] = [], whole = await openedBefore(marker);
  await start(watched(whole, (path) => writes.push(path)));
  expect(writes.length).toBeGreaterThan(10);
  for (let stop = 0; stop < writes.length; stop++) {
    const fs = await openedBefore(marker), before = await stored(fs);
    let n = 0;
    const run = start(watched(fs, () => { if (n++ >= stop) throw new Error("the page died"); }));
    // Notes with the present ids show in any case, so that failure is only told. Old ids must not stay half changed.
    if (marker) expect((await run).notesLeft).toEqual(new Error("the page died"));
    else await expect(run).rejects.toThrow("the page died");
    const between = await stored(fs);
    expect(between.map((log) => log.map((r) => r.rev))).toEqual(before.map((log) => log.map((r) => r.rev)));
    await start(fs);
    expect(await stored(fs)).toEqual(wanted(before));
  }
});
