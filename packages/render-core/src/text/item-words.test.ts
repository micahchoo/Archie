import { describe, it, expect } from "vitest";
import { itemWords } from "./item-words.js";
import { searchIn } from "./match.js";

describe("itemWords", () => {
  it("gives the title, the description and every detail value, one on each line, as written", () => {
    expect(itemWords({
      label: "Été at the Harbour", summary: "Two boats.",
      metadata: [{ value: "1887" }, { value: "Boats" }, { value: "Harbours" }],
    })).toBe("Été at the Harbour\nTwo boats.\n1887\nBoats\nHarbours");
  });

  it("leaves no empty line for what an item does not have", () => {
    expect(itemWords({ label: "Letter" })).toBe("Letter");
    expect(itemWords({ label: "Letter", summary: "", metadata: [{ value: "" }, { value: "1890" }] })).toBe("Letter\n1890");
  });

  it("lets a search find an item by a date that is only in its details", () => {
    const words = itemWords({ label: "Letter", metadata: [{ value: "3 May 1887" }] });
    expect(searchIn([words], "1887").finds(words)).toBe(true);
  });
});
