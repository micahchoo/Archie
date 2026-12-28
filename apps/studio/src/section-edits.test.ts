import { describe, expect, it } from "vitest";
import { itemForNewSection } from "./section-edits.js";

const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
const shows = (objectId: string, start?: string) => ({ id: `s-${objectId}`, title: "", objectId, ...(start ? { start } : {}) });

describe("the item that a new section shows", () => {
  it("is the first one that no section shows, wherever the section is added", () => {
    const written = [shows("a"), shows("b", "xywh=1,1,5,5")];
    expect(itemForNewSection([], undefined, items)).toBe("a");
    for (const above of [undefined, ...written]) expect(itemForNewSection(written, above, items)).toBe("c");
    expect(itemForNewSection([shows("c")], shows("c"), items)).toBe("a");
  });
  it("is the one above when every item is shown, and there is none without items", () => {
    const all = [shows("a"), shows("b"), shows("c")];
    expect(itemForNewSection(all, all[1], items)).toBe("b");
    expect(itemForNewSection(all, shows("removed"), items)).toBe("a");
    expect(itemForNewSection([], undefined, [])).toBeUndefined();
  });
});
