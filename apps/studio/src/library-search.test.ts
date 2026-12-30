import { render } from "svelte/server";
import { beforeAll, expect, it } from "vitest";
import LibraryHome from "./LibraryHome.svelte";
import { libraryItems } from "./library-items-part.svelte.js";
import type { ExhibitMeta } from "./store.js";

const exhibit = (title: string, ...labels: string[]) => ({ id: title, slug: title.toLowerCase(), title, objects: labels.map((label) => ({ id: label, label, source: "s" })) }) as ExhibitMeta;
const page = (gallerySearch: string, exhibits = [exhibit("Letters", "Anna"), exhibit("Maps", "Harbour")]) => render(LibraryHome, { props: {
  exhibits, gallerySearch, isTemplate: () => false, binding: { kind: "unbound" }, bindingBusy: false, recents: [], rights: {}, safety: () => {}, actions: () => {},
} as never }).body.replaceAll("<!---->", "").replace(/<!--.*?-->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

beforeAll(() => libraryItems.ready()); // the search is not in the start of Studio

it("a search that finds no exhibit says that it hides them, and has a way to clear it", () => {
  expect(page("wax")).toContain("Your 2 exhibits are still here. The search “wax” hides them. Clear the search");
  expect(page("wax", [exhibit("Letters")])).toContain("Your exhibit is still here. The search “wax” hides it. Clear the search");
  for (const search of ["", "letters", "Anna"]) expect(page(search)).not.toContain("hides");
});
