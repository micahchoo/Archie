import { expect, it } from "vitest";
import { cutName } from "./name-end.js";

it.each([
  ["accession_1952_letters_104_recto", "accession_1952_letters_", "104_recto"],
  ["Letter 4 from the harbour, with the old lighthouse 4", "Letter 4 from the harbour, with the old ligh", "thouse 4"],
  ["averyveryverylongwordwithoutanend", "averyveryverylongwordwith", "outanend"],
  ["Harbour", "Harbour", ""],
])("keeps the end of %s", (name, start, end) => expect(cutName(name)).toEqual([start, end]));
