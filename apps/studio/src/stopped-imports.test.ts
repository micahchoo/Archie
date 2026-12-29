// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { forgetLibraryForTests, openedLibrary } from "./open-library.js";
import { importStarts, tellStoppedImports } from "./stopped-imports.js";

const exhibits = [{ slug: "box-1", objects: [1, 2] }, { slug: "box-2", objects: [1] }];
const said: string[] = [];
const tell = () => tellStoppedImports(exhibits, (slug, message) => said.push(`${slug}: ${message}`));
const asks = () => !globalThis.dispatchEvent(new Event("beforeunload", { cancelable: true }));
/** What the import has written when its page goes: `end` never runs. */
function pageGoesIn(start: () => { end: () => void }): void {
  const run = start(), left = { ...localStorage };
  run.end();
  for (const [key, value] of Object.entries(left)) localStorage.setItem(key, value as string);
}

beforeEach(() => { localStorage.clear(); said.length = 0; forgetLibraryForTests(); openedLibrary("mine"); });

describe("an import that a closing page stops", () => {
  it("makes the browser ask while one runs, and not after the last one", () => {
    expect(asks()).toBe(false);
    const a = importStarts({ slugs: [], total: 3 }), b = importStarts({ slug: "box-1", before: 0, total: 9 });
    a.end();
    expect(asks()).toBe(true);
    expect(tell()).toBeNull(); // this page still runs it
    b.end();
    expect(asks()).toBe(false);
  });
  it("is told once at the next start, with the exhibits that Undo takes away", () => {
    pageGoesIn(() => { const run = importStarts({ slugs: [], total: 0, name: "Archive" }); run.now({ slugs: ["box-1", "box-2", "gone"], total: 60, name: "Archive" }); return run; });
    expect(tell()).toMatchObject({ slugs: ["box-1", "box-2"], message: "The import of “Archive” stopped when the page closed. 2 of 60 exhibits are here, and the last can lack some of its items." });
    expect(tell()).toBeNull();
  });
  it("into one exhibit is told there, and counts what came and not what was there", () => {
    pageGoesIn(() => importStarts({ slug: "box-1", before: 1, total: 380 }));
    pageGoesIn(() => importStarts({ slug: "box-2", before: 0, total: 1 })); // all of it came
    expect(tell()).toBeNull();
    expect(said).toEqual(["box-1: An import stopped when the page closed. 1 of 380 items is here."]);
  });
  it("of another library is not told", () => {
    pageGoesIn(() => importStarts({ slugs: ["box-1"], total: 3 }));
    openedLibrary("another");
    expect(tell()).toBeNull();
  });
});
