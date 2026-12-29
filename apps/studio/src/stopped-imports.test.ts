// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryFilesystem } from "@render/core";
import { stubStore } from "./stub-store.js";

const exhibits = [{ slug: "box-1", objects: [1, 2] }, { slug: "box-2", objects: [1] }];
const said: string[] = [];
const asks = () => !globalThis.dispatchEvent(new Event("beforeunload", { cancelable: true }));
let fs: MemoryFilesystem;
/** A page. The modules are new, as after a reload. The store is what an earlier page left. */
async function page() {
  vi.resetModules();
  stubStore(fs);
  const { importStarts, tellStoppedImports, importElsewhere } = await import("./stopped-imports.js"), { savesEnded } = await import("./save-queue.svelte.js");
  return { importStarts, importElsewhere, ended: savesEnded, tell: (tookOver = false) => tellStoppedImports(exhibits, (slug, message) => said.push(`${slug}: ${message}`), tookOver) };
}

beforeEach(() => { localStorage.clear(); said.length = 0; fs = new MemoryFilesystem(); });

describe("an import that a closing page stops", () => {
  it("makes the browser ask while one runs, and not after the last one", async () => {
    const p = await page();
    expect(asks()).toBe(false);
    const a = p.importStarts({ slugs: [], total: 3 }), b = p.importStarts({ slug: "box-1", before: 0, total: 9 });
    a.end();
    expect(asks()).toBe(true);
    expect(await p.tell()).toBeNull(); // this page still runs it
    b.end();
    expect(asks()).toBe(false);
    await p.ended();
    expect(await (await page()).tell()).toBeNull();
    expect(said).toEqual([]);
  });
  it("is told once at the next start, with the exhibits that Undo takes away", async () => {
    const p = await page();
    await p.importStarts({ slugs: [], total: 0, name: "Archive" }).now({ slugs: ["box-1", "box-2", "gone"], total: 60, name: "Archive" });
    const next = await page();
    expect(await next.tell()).toMatchObject({ slugs: ["box-1", "box-2"], message: "The import of “Archive” stopped when the page closed. 2 of 60 exhibits are here, and the last can lack some of its items." });
    expect(await next.tell()).toBeNull();
    await next.ended();
    expect(await (await page()).tell()).toBeNull();
  });
  it("into one exhibit is told there, and counts what came and not what was there", async () => {
    const p = await page();
    p.importStarts({ slug: "box-1", before: 1, total: 380 });
    p.importStarts({ slug: "box-2", before: 0, total: 1 }); // all of it came
    await p.ended();
    expect(await (await page()).tell()).toBeNull();
    expect(said).toEqual(["box-1: An import stopped when the page closed. 1 of 380 items is here."]);
  });
  it("is known although the browser lost all that localStorage had: it writes that to the disk late", async () => {
    const p = await page();
    p.importStarts({ slug: "box-1", before: 0, total: 55 });
    await p.ended();
    localStorage.clear();
    await (await page()).tell();
    expect(said).toEqual(["box-1: An import stopped when the page closed. 2 of 55 items are here."]);
  });
});

describe("an import that a take-over stops", () => {
  it("is known to the other tab while it runs, and told there with the reason", async () => {
    const a = await page();
    const run = a.importStarts({ slug: "box-1", before: 0, total: 240 });
    await a.ended();
    const b = await page();
    expect(await b.importElsewhere()).toBe("An import of 240 items is running in the other tab. If you take over editing, it stops, and only what has come by then stays.");
    await b.tell(true);
    expect(said).toEqual(["box-1: An import stopped when you took over editing. 2 of 240 items are here."]);
    run.end();
  });
  it("is not named after it has ended", async () => {
    const a = await page(), run = a.importStarts({ slugs: [], total: 3 });
    await a.ended();
    expect(await (await page()).importElsewhere()).toMatch(/^An import of 3 exhibits is running/);
    run.end();
    await a.ended();
    expect(await (await page()).importElsewhere()).toBeNull();
  });
});
