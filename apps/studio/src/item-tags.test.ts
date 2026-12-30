import { describe, expect, it } from "vitest";
import { addTags, tagsFrom, tagsInUse } from "./item-tags.js";

const subject = (value: string) => ({ property: "dcterms:subject", value });
const item = (id: string, ...tags: string[]) => ({ id, metadata: [{ property: "dcterms:creator", value: "Anna" }, ...tags.map(subject), { property: "dcterms:date", value: "1887" }] });

describe("tagsFrom", () => {
  it("takes the comma of each script", () => expect(tagsFrom("خط، نسخ、写本，纸, ink")).toEqual(["خط", "نسخ", "写本", "纸", "ink"]));
  it("takes the words between commas, each one time", () => expect(tagsFrom(" Harbour, flood ,, harbour")).toEqual(["Harbour", "flood"]));
});

describe("addTags", () => {
  it("puts a tag after the tags that an item has, and leaves its other details", () => {
    const patches = addTags([item("a", "Letters")], ["Harbour"]);
    expect(patches.get("a")!.metadata!.map((m: { value: string }) => m.value)).toEqual(["Anna", "Letters", "Harbour", "1887"]);
  });
  it("gives each item only what it lacks, and no patch to one that has all", () => {
    const patches = addTags([item("a", "harbour"), item("b", "Letters; Harbour"), item("c"), { id: "d" }], ["Harbour"]);
    expect([...patches.keys()]).toEqual(["c", "d"]);
    expect(patches.get("d")).toEqual({ metadata: [subject("Harbour")] }); // only the details, so credit and licence stay
  });
});

describe("tagsInUse", () => {
  it("has the most used first, and one spelling of each", () =>
    expect(tagsInUse([item("a", "Flood"), item("b", "Harbour", "Flood"), item("c", "flood")])).toEqual(["Flood", "Harbour"]));
});
