import { describe, it, expect } from "vitest";
import { deletedExhibitsMessage, deletionQuestion, putBack, removedItemsMessage, sectionsLosing, sectionsLosingAcross, movedItemsMessage } from "./removal.js";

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

  it("for items of two exhibits, names only the sections that show them", () => {
    const exhibits = [{ slug: "x", sections: [section("Dawn", "a"), section("", "b")] }, { slug: "y", sections: [section("Noon", "a")] }, { slug: "z" }];
    expect(sectionsLosingAcross([{ slug: "x", objectId: "b" }, { slug: "y", objectId: "a" }], exhibits)).toBe("2 sections show these items: “Section 2”, “Noon”. The sections stay, without them.");
    expect(sectionsLosingAcross([{ slug: "y", objectId: "b" }, { slug: "z", objectId: "a" }], exhibits)).toBeNull();
  });

  it("says where the items went", () => {
    expect(movedItemsMessage(["Folio 1"], "Atlas")).toBe("Moved “Folio 1” to “Atlas”.");
    expect(movedItemsMessage(["Folio 1", "Folio 2"], "Atlas")).toBe("Moved 2 items to “Atlas”.");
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

describe("what a deleted exhibit says", () => {
  const exhibit = (title: string, items: number) =>
    ({ id: title, slug: title, title, objects: Array.from({ length: items }, (_, i) => ({ id: `${title}${i}`, source: "", label: "" })) });

  it("names one exhibit and what goes with it", () => {
    const charts = exhibit("Star charts", 3);
    expect(deletionQuestion([charts], false)).toEqual({
      title: "Delete “Star charts”?", takes: "It goes with its 3 items and all notes.", button: "Delete exhibit",
    });
    expect(deletedExhibitsMessage([charts])).toBe("Deleted “Star charts” and its 3 items.");
    expect(deletedExhibitsMessage([exhibit("x".repeat(80), 1)])).toBe(`Deleted “${"x".repeat(48)}…” and its 1 item.`);
    expect(deletionQuestion([exhibit("Empty", 0)], false).takes).toBe("");
    expect(deletionQuestion([charts], false, "Parish").takes).toMatch(/^It goes with its .*\. It also goes from your folder “Parish”\. To keep a copy, cancel and copy that folder first\.$/);
    expect(deletionQuestion([exhibit("Empty", 0)], false, "Parish").takes).toMatch(/^It also goes from your folder/);
    expect(deletionQuestion([charts, exhibit("B", 1)], false, "Parish").takes).toContain("They also go from your folder “Parish”.");
    expect(deletedExhibitsMessage([exhibit("Empty", 0)])).toBe("Deleted “Empty”.");
  });

  it("counts many, names the first three, and says when it is all of them", () => {
    const many = ["A", "B", "C", "D", "E"].map((t) => exhibit(t, 1));
    expect(deletionQuestion(many, true)).toEqual({
      title: "Delete all 5 exhibits?", takes: "“A”, “B”, “C” and 2 more, with their 5 items and all notes.", button: "Delete 5 exhibits",
    });
    expect(deletionQuestion(many, false).title).toBe("Delete 5 exhibits?");
    expect(deletedExhibitsMessage(many)).toBe("Deleted 5 exhibits.");
  });
});
