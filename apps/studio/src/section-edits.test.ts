import { describe, expect, it } from "vitest";
import { itemForNewSection } from "./section-edits.js";

const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
const shows = (objectId: string, start?: string) => ({ id: `s-${objectId}`, title: "", objectId, ...(start ? { start } : {}) });

describe("the item that a new section shows", () => {
  it("is the next one that no section shows", () => {
    const written = [shows("a"), shows("b")];
    expect(itemForNewSection([], undefined, items)).toBe("a");
    expect(itemForNewSection(written, written[0], items)).toBe("c");
    expect(itemForNewSection([shows("c")], shows("c"), items)).toBe("a");
  });
  it("stays the same after a section with a view, which is close reading", () => {
    const close = shows("b", "xywh=1,1,5,5");
    expect(itemForNewSection([close], close, items)).toBe("b");
  });
  it("stays when every item is shown, and there is none without items", () => {
    const all = [shows("a"), shows("b"), shows("c")];
    expect(itemForNewSection(all, all[1], items)).toBe("b");
    expect(itemForNewSection([], undefined, [])).toBeUndefined();
  });
});
