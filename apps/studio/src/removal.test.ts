import { describe, it, expect } from "vitest";
import { putBack, removedItemsMessage, sectionsLosing } from "./removal.js";

const list = (ids: string) => [...ids].map((id) => ({ id }));
const back = (now: string, before: string, gone: string) => putBack(list(now), list(before), new Set(gone)).map((o) => o.id).join("");

describe("putBack", () => {
  it("gives each removed one its old place: first, middle, last, neighbours, all", () => {
    expect(back("bcd", "abcd", "a")).toBe("abcd");
    expect(back("abd", "abcd", "c")).toBe("abcd");
    expect(back("abc", "abcd", "d")).toBe("abcd");
    expect(back("ad", "abcd", "bc")).toBe("abcd");
    expect(back("", "abcd", "abcd")).toBe("abcd");
  });

  it("keeps what the author did after the removal: a new order, an addition, another removal", () => {
    expect(back("dcax", "abcd", "b")).toBe("dcabx");
    expect(back("cd", "abcd", "b")).toBe("bcd");
  });

  it("adds nothing that is there already", () => {
    expect(back("abc", "abc", "b")).toBe("abc");
  });
});

describe("what a removal says", () => {
  const section = (title: string, objectId: string) => ({ id: title, title, objectId });

  it("names the sections that show the item, and is silent when none does", () => {
    const sections = [section("Dawn", "a"), section("Noon", "b"), section("", "a")];
    expect(sectionsLosing(new Set(["c"]), sections)).toBeNull();
    expect(sectionsLosing(new Set(["b"]), sections)).toBe("Section “Noon” shows this item. The section stays, without it.");
    expect(sectionsLosing(new Set(["a"]), sections)).toBe("2 sections show this item: “Dawn”, “Section 3”. The sections stay, without it.");
  });

  it("names three of many sections", () => {
    const many = ["1", "2", "3", "4", "5"].map((t) => section(t, "a"));
    expect(sectionsLosing(new Set(["a", "b"]), many)).toContain("“1”, “2”, “3” and 2 more.");
  });

  it("counts the notes that went with the items", () => {
    expect(removedItemsMessage(["Folio 1"], 0)).toBe("Removed “Folio 1”.");
    expect(removedItemsMessage(["Folio 1"], 1)).toBe("Removed “Folio 1” and its note.");
    expect(removedItemsMessage(["a", "b"], 5)).toBe("Removed 2 items and their 5 notes.");
  });
});
