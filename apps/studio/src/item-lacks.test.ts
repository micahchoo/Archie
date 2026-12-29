import { describe, expect, it } from "vitest";
import { lacksLicence, lacksName, noLicenceMeans } from "./item-lacks.js";

describe("what an item lacks", () => {
  it("a name: when it is blank or the one that an import gives", () => {
    expect(["", "  ", "Untitled object", "untitled object "].map(lacksName)).toEqual([true, true, true, true]);
    expect(["Untitled", "scan_01", "Untitled object 2"].map(lacksName)).toEqual([false, false, false]);
  });
  it("a licence: its own, because visitors do not see that of the exhibit there, and they do not see a hidden item", () => {
    expect([{}, { rights: "" }, { rights: "https://creativecommons.org/licenses/by/4.0/" }, { hidden: true as const }].map(lacksLicence)).toEqual([true, true, false, false]);
    expect(noLicenceMeans([{}, {}])).toBe("Visitors see no licence on these items, also when their exhibit has one.");
    expect(noLicenceMeans([{}, { hidden: true }, { hidden: true, rights: "x" }])).toBe("Visitors see no licence on these items, also when their exhibit has one. 1 hidden item without a licence is not here.");
    expect(noLicenceMeans([{ hidden: true }, { hidden: true }])).toMatch(/2 hidden items without a licence are not here\.$/);
  });
});
