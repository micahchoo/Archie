import { expect, it } from "vitest";
import { twoVersionsText } from "./two-versions-text.js";

const said = (notes: number, sections: number, examples = ["Letters"]) => twoVersionsText({ code: "two-versions", severity: "warn", count: notes + sections, examples, undecided: { notes, sections, slug: "letters" } });
it("says what has two versions, where, and what visitors get", () => {
  expect(said(3, 0)).toBe("3 notes have two versions, in “Letters”. Visitors see both until you choose one in Review.");
  expect(said(1, 0)).toBe("1 note has two versions, in “Letters”. Visitors see both until you choose one in Review.");
  expect(said(0, 1)).toBe("1 section has two versions, in “Letters”. Visitors see one of them until you choose in Review.");
  expect(said(2, 1, ["Letters", "Maps"])).toBe("2 notes and 1 section have two versions, in “Letters”, “Maps”. Choose in Review which one stays.");
});
