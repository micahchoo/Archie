import { describe, expect, it } from "vitest";
import { languageOf } from "./language.js";

const says = (...values: string[]) => ({ metadata: values.map((value) => ({ property: "dcterms:language", value })) });

describe("the language of a text, for its lang attribute", () => {
  it.each([
    ["ar", "ar"], [" fa-IR ", "fa-IR"], ["ara", "ar"], ["zh-hant", "zh-Hant"], // a code (BCP 47), as Dublin Core asks for it
    ["Arabic", "ar"], ["persian", "fa"], ["العربية", "ar"], ["Deutsch", "de"], ["日本語", "ja"], // the name that a person types
  ])("%s is %s", (value, tag) => expect(languageOf(says(value))).toBe(tag));

  it.each([[["Medieval Arabic script"]], [["unknown"]], [["a"]], [["ar", "fa"]], [["Arabic; Persian"]], [[]]])("claims nothing for %j", (values) => {
    expect(languageOf(says(...values))).toBe("");
  });

  it("the exhibit's goes before the library's, and an exhibit with two languages does not get that of the library", () => {
    expect(languageOf(says("fa"), says("ar"))).toBe("fa");
    expect(languageOf({}, says("ar"))).toBe("ar");
    expect(languageOf(says("fa", "de"), says("ar"))).toBe("");
    expect(languageOf(undefined, undefined)).toBe("");
  });
  it("the same one twice is one", () => expect(languageOf(says("ar", "Arabic"))).toBe("ar"));
});
