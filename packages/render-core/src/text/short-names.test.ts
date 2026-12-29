import { describe, expect, it } from "vitest";
import { shortNames } from "./short-names.js";

const cut = (...names: string[]) => { const short = shortNames(names); return names.map((name) => short(name)); };

describe("names under small pictures", () => {
  it.each([
    ["accession_1952_letters_104_recto", "accession_1952_letters_", "104_recto"],
    ["Letter 4 from the harbour, with the old lighthouse 4", "Letter 4 from the harbour, with the old ligh", "thouse 4"],
    ["averyveryverylongwordwithoutanend", "averyveryverylongwordwith", "outanend"],
  ])("keeps the end of %s, when another one begins like it", (name, start, end) => expect(cut(name, `${name.slice(0, 12)}!`, "Map")[0]).toEqual([start, end]));

  it("shows the part that differs, when all start with the same words, and end with the same", () => {
    expect(cut("Letter 7, Anna to the baker", "Letter 12, Piet to the baker", "Letter 13, Jo to the baker").map((n) => n.join(""))).toEqual(["…7, Anna…", "…12, Piet…", "…13, Jo…"]);
    expect(cut("accession_1952_letters_104_recto", "accession_1952_letters_104_verso", "accession_1952_letters_105_recto").map((n) => n.join(""))).toEqual(["…104_recto", "…104_verso", "…105_recto"]);
  });
  it("keeps the start of a long one, when no other begins like it", () => {
    expect(cut("Letter 10, Jo to the baker", "Letter 11, a visit to Anna to the baker")[1]).toEqual(["…11, a visit to Anna…", ""]);
    expect(cut("A walk along the harbour", "Map")[0]).toEqual(["A walk along the harbour", ""]);
  });
  it("never cuts in a word or a number, and leaves no name empty", () => {
    expect(cut("Photograph 10 of the harbour", "Photograph 11 of the station").map((n) => n.join(""))).toEqual(["…10 of the harbour", "…11 of the station"]);
    expect(cut("Harbour lights at night", "Harbour lights at night 2").map((n) => n.join(""))).toEqual(["…night", "…night 2"]);
    expect(cut("Photographer", "Photographs of the harbour").map((n) => n.join(""))).toEqual(["Photographer", "Photographs of the harbour"]);
    expect(cut("The old harbour", "The old harbour").map((n) => n.join(""))).toEqual(["The old harbour", "The old harbour"]);
  });
  it("leaves names whole that have room, and one that is alone", () => {
    expect(cut("Letter 1", "Letter 12")).toEqual([["Letter 1", ""], ["Letter 12", ""]]);
    expect(cut("Letter 7, Anna to the baker").map((n) => n.join(""))).toEqual(["Letter 7, Anna to the baker"]);
  });
});
