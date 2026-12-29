import { render } from "svelte/server";
import { describe, expect, it } from "vitest";
import AboutPage from "./AboutPage.svelte";
import { addressRefusal, isFromTitle, slugify, typedAddress } from "./slug.js";

it("a typed address keeps the letter under a mark; the address of a title stays as it always was", () => {
  expect(typedAddress(" Café & Bärte ")).toBe("cafe-barte");
  expect(slugify("Café", "exhibit")).toBe("caf");
  expect(typedAddress("Письма")).toBe("");
});

it("an address follows the title only when the title made it", () => {
  expect(isFromTitle("letters", "Letters")).toBe(true);
  expect(isFromTitle("letters-2", "Letters")).toBe(true);
  expect(isFromTitle("letters-home", "Letters")).toBe(false);
  expect(isFromTitle("post", "Letters")).toBe(false);
  expect(isFromTitle("exhibit", "Письма")).toBe(true);
});

describe("an address that is not free", () => {
  const exhibits = [{ id: "ex-letters", slug: "post", title: "Letters" }, { id: "ex-atlas", slug: "atlas", title: "Atlas" }];
  it("is refused with the name of the exhibit that has it, or had it first", () => {
    expect(addressRefusal("atlas", "post", exhibits)).toBe("“Atlas” has this address. Choose another one.");
    expect(addressRefusal("letters", "atlas", exhibits)).toBe("This was the first address of “Letters”. Choose another one.");
  });
  it("is refused when it has no letter that an address can have, and when other files are there", () => {
    expect(addressRefusal("", "post", exhibits)).toContain("a to z");
    for (const slug of ["sample", "gone"]) expect(addressRefusal(slug, "post", exhibits, (s) => s === "gone")).toContain("other files");
  });
  it("an exhibit can keep its address, and go back to its first one", () => {
    expect(addressRefusal("post", "post", exhibits, () => true)).toBeNull();
    expect(addressRefusal("letters", "post", exhibits)).toBeNull();
  });
});

it("About has the address with the whole web address and what a change does, and offers the one of the title", () => {
  const nothing = () => {}, none = (() => {}) as never;
  const about = (more: object) => render(AboutPage, { props: { slug: "letters", title: "Letters", summary: "", rights: {}, unlisted: false, itemCount: 0, noteCount: 0, sectionCount: 0, readonly: false, edit: nothing, onremove: nothing, onback: nothing, safety: none, actions: none, ...more } }).body.replace(/<!--.*?-->/g, "");
  const onaddress = async () => null;
  expect(about({})).not.toContain("Address");
  const known = about({ base: "https://ada.github.io/mine/", onaddress });
  expect(known.replace(/<[^>]*>/g, "")).toContain("https://ada.github.io/mine/letters/");
  expect(known).not.toContain("stop working"); // nothing is about to change
  expect(known).not.toContain("Use the title");
  expect(about({ onaddress })).toContain("The web address will end with");
  expect(about({ onaddress, title: "Post" })).toContain("Use the title: post");
});
