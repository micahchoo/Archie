// A page that dies after it stored a file and before the library names it. The store is real, over memory.
import { beforeEach, expect, it, vi } from "vitest";
import { MemoryFilesystem, type FsDirectory } from "@render/core";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubStore } from "./stub-store.js";

let fs: MemoryFilesystem, tabs = 1;
beforeEach(() => { fs = new MemoryFilesystem(); tabs = 1; stubLocalStorage(); });
const item = (name: string) => ({ id: name, label: name, source: `/assets/${name}.jpg`, thumbnail: `/assets-thumb/${name}.jpg`, provenance: { originalName: `${name}-first.jpg` } });
const library = (...names: string[]) => ({ exhibits: [{ id: "ex-a", slug: "a", title: "A", objects: names.map(item) }] });

/** A page. The modules are new, as after a reload. */
async function page() {
  vi.resetModules();
  stubStore(fs);
  Object.assign(navigator, { locks: { query: async () => ({ held: Array.from({ length: tabs }, () => ({ name: "archie.open-tab" })) }), request: async () => {} } });
  const store = await import("./store.js"), storing = await import("./storing.js"), queue = await import("./save-queue.svelte.js");
  const files = async (name: string) => {
    await store.saveOriginalFile("a", `${name}-first.jpg`, new Blob(["first"]));
    await store.saveAssetFile("a", `${name}.jpg`, new Blob(["master"]));
    await store.saveThumbFile("a", `${name}.jpg`, new Blob(["small"]));
  };
  return { ...store, ...storing, files, ended: queue.savesEnded };
}
const project = async () => (await fs.root()).getDirectory("archie-demo-project");
async function media(): Promise<string[]> {
  const out: string[] = [];
  const walk = async (dir: FsDirectory, at: string): Promise<void> => { for await (const { name, kind } of dir.entries()) if (kind === "directory") await walk(await dir.getDirectory(name), `${at}${name}/`); else out.push(at + name); };
  await walk(await (await project()).getDirectory("exhibits", { create: true }), "");
  return out.sort();
}
const of = (name: string) => [`a/assets-original/${name}-first.jpg`, `a/assets-thumb/${name}.jpg`, `a/assets/${name}.jpg`];
const list = async () => { try { return await (await (await project()).getFile("storing.json")).getFile().then((f) => f.text()); } catch { return null; } };

it("the next start removes the files that no item got, and only those", async () => {
  const p = await page();
  await p.files("deleted"); // the person took its item away: it can be brought back by hand, and is not Archie's to remove
  await p.willStore("a", "lost", item("lost"));
  await p.files("lost");
  const kept = await p.willStore("a", "kept", item("kept"));
  await p.files("kept");
  await p.saveLibraryMeta(library("kept") as never);
  void kept; // killed before the list was written again
  const next = await page();
  await next.clearStopped(() => library("kept"));
  expect(await media()).toEqual([...of("deleted"), ...of("kept")].sort());
  expect(await list()).toBeNull();
});

it("an act that has ended leaves no list", async () => {
  const p = await page();
  const done = [await p.willStore("a", "1", item("1")), await p.willStore("a", "2", item("2"))];
  expect(JSON.parse((await list())!)).toHaveLength(2);
  for (const stored of done) stored();
  await p.ended();
  expect(await list()).toBeNull();
});

it("while another tab is open nothing goes, also what this tab lists stays beside it, and the start after that removes it", async () => {
  const other = await page();
  await other.willStore("a", "lost", item("lost"));
  await other.files("lost");
  tabs = 2;
  const p = await page();
  await p.clearStopped(() => library());
  expect(await media()).toEqual(of("lost").sort());
  await p.willStore("a", "new", item("new"));
  expect(JSON.parse((await list())!).map((c: { id: string }) => c.id)).toEqual(["lost", "new"]);
  tabs = 1;
  await (await page()).clearStopped(() => library());
  expect(await media()).toEqual([]);
});

it("a file that this page needs again stays: the first file of a turn that is made once more", async () => {
  const p = await page();
  await p.willStore("a", "x", item("x"));
  await p.files("x");
  const next = await page();
  await next.willStore("a", "x", { source: "/assets/y.jpg", provenance: { originalName: "x-first.jpg" } });
  await next.clearStopped(() => library());
  expect(await media()).toEqual(["a/assets-original/x-first.jpg"]);
});

it("a list that is torn, or not a list, removes nothing", async () => {
  for (const text of ["", "[{", "{}", `[null, 1, {"slug":"a"}]`]) {
    const p = await page();
    await p.files("x");
    const w = await (await (await project()).getFile("storing.json", { create: true })).writable();
    await w.write(text); await w.close();
    await (await page()).clearStopped(() => library());
    expect(await media()).toEqual(of("x").sort());
  }
});
