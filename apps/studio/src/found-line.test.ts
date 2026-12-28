import { expect, it } from "vitest";
import { searchFor } from "@render/core";
import { foundLine } from "./found-line.js";

const o = { label: "scan_02", summary: "A walk along the river, past the church and on to the old mill", metadata: [{ property: "dcterms:date", value: "3 May 1887" }, { property: "dcterms:creator", value: "Zoë Weaver" }] };
const why = (query: string) => foundLine(o, query, searchFor(query));

it("shows the words that were found, from near the place", () => expect(why("mill")).toBe("…n to the old mill"));
it("shows a short value as it is", () => { expect(why("1887")).toBe("3 May 1887"); expect(why("zoe")).toBe("Zoë Weaver"); });
it("says only where, when the words are in different fields", () => expect(why("zoe 1887")).toBe("found in its details"));
it("is silent when the name says it, or nothing is searched", () => { expect(why("scan")).toBe(""); expect(why(" ")).toBe(""); });
