// A library from anyone names the colours of its readings, and every reader puts them into a style.
import { describe, expect, it } from "vitest";
import { MemoryFilesystem, asExhibitId, asLibraryId, asObjectId, fsJsonSource, loadLibrary, publishLibrary, readExhibitTree, workingToLibrary, type Library } from "../index.js";

const HOSTILE = "red;background:url(https://tracker.test/a.png)";
const library: Library = {
  id: asLibraryId("l"), title: "L",
  exhibits: [{
    id: asExhibitId("e"), slug: "e", title: "E",
    objects: [{ id: asObjectId("o"), label: "O", source: "https://a.test/o.png" }],
    readings: [{ id: "good", name: "Good", colour: "#3a6b4c" }, { id: "bad", name: "Bad", colour: HOSTILE }],
  }],
};
const EXPECTED = [{ id: "good", name: "Good", colour: "#3a6b4c" }, { id: "bad", name: "Bad" }];

describe("the colour of a reading is a colour or nothing", () => {
  it("for a reader and for an import into Studio", async () => {
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library, () => [], { baseUrl: "https://a.test/" });
    expect((await readExhibitTree(fsJsonSource(fs), "e")).readings).toEqual(EXPECTED);
    expect((await loadLibrary(fs)).library.exhibits[0]!.readings).toEqual(EXPECTED);
  });
  it("for a library that Studio keeps from before", () => {
    const { exhibits } = workingToLibrary({ exhibits: [{ id: "e", slug: "e", title: "E", objects: [], readings: library.exhibits[0]!.readings! }] });
    expect(exhibits[0]!.readings).toEqual(EXPECTED);
  });
});
