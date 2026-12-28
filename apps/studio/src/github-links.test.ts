import { describe, expect, it } from "vitest";
import { newRepoUrl, newTokenUrl, parseRepoAddress } from "./github-links.js";

describe("the links to GitHub", () => {
  it("a new repository is named after the library, and is public", () => {
    expect(newRepoUrl("Voynich Folios")).toBe("https://github.com/new?name=voynich-folios&visibility=public");
  });
  it("a new token asks for the two permissions that a publish uses, for the owner when there is one", () => {
    expect(newTokenUrl("")).toBe("https://github.com/settings/personal-access-tokens/new?name=Archie&contents=write&pages=write");
    expect(newTokenUrl(" ada ")).toMatch(/&target_name=ada$/);
  });
});

describe("parseRepoAddress", () => {
  it.each([
    "https://github.com/ada/letters", "https://github.com/ada/letters/", "http://www.github.com/ada/letters.git",
    "github.com/ada/letters?tab=readme-ov-file", "https://github.com/ada/letters#readme", "git@github.com:ada/letters.git", " ada/letters\n",
  ])("%j", (text) => expect(parseRepoAddress(text)).toEqual({ owner: "ada", repo: "letters" }));
  it("keeps the dots of a user site", () => expect(parseRepoAddress("https://github.com/ada/ada.github.io")).toEqual({ owner: "ada", repo: "ada.github.io" }));
  it.each(["", "letters", "https://github.com/ada", "github.com/ada", "ada.github.io/letters", "https://gitlab.com/ada/letters", "https://github.com/ada/letters/settings/pages", "see https://github.com/ada/letters", "ada / letters"])(
    "%j is not one", (text) => expect(parseRepoAddress(text)).toBeNull());
});
