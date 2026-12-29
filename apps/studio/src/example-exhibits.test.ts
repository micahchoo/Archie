import { expect, it } from "vitest";
import { DEFAULT_EXHIBITS } from "./example-exhibits.js";
import { EXAMPLE_MARKS } from "./seed-data.js";
import { markOf } from "./stub-examples.js";

it("the marks that a start reads are those of the examples", () => {
  expect(EXAMPLE_MARKS).toEqual(DEFAULT_EXHIBITS.map(markOf));
});
