import { describe, expect, it } from "vitest";
import { mapCredit } from "./map-credit.js";

const links = (attribution?: string) =>
  mapCredit({ kind: "xyz", template: "https://t.test/{z}/{x}/{y}.png", maxZoom: 3, ...(attribution === undefined ? {} : { attribution }) });

describe("mapCredit", () => {
  it("keeps the author's words, and links OpenStreetMap and each web address", () => {
    const credit = "© OpenStreetMap contributors, tiles by Ada (https://ada.test/OpenStreetMap).";
    expect(links(credit).map((p) => p.text).join("")).toBe(credit);
    expect(links(credit).flatMap((p) => p.href ?? [])).toEqual(["https://www.openstreetmap.org/copyright", "https://ada.test/OpenStreetMap"]);
  });
  it("makes no link of an address that can run code", () => {
    expect(links("javascript:alert(1)")).toEqual([{ text: "javascript:alert(1)" }]);
  });
  it("is empty without a credit", () => {
    for (const none of [undefined, "", "  "]) expect(links(none)).toEqual([]);
  });
});
