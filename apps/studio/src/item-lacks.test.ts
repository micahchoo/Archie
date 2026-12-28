import { describe, expect, it } from "vitest";
import { lacksName } from "./item-lacks.js";

describe("what an item lacks", () => {
  it("a name: when it is blank or the one that an import gives", () => {
    expect(["", "  ", "Untitled object", "untitled object "].map(lacksName)).toEqual([true, true, true, true]);
    expect(["Untitled", "scan_01", "Untitled object 2"].map(lacksName)).toEqual([false, false, false]);
  });
});
