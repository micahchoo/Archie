import { expect, it } from "vitest";
import { sectionUse } from "./section-use.js";

const shown = (...ids: string[]) => sectionUse(ids.map((objectId) => ({ objectId })));

it("says where the story shows an item, and stays short when that is in many places", () => {
  const use = shown("a", "b", "a", "c", "c", "c", "c");
  expect(use.get("a")).toBe("Sections 1, 3");
  expect(use.get("b")).toBe("Section 2");
  expect(use.get("c")).toBe("4 sections");
  expect(use.get("d")).toBeUndefined();
});
