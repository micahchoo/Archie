import { render } from "svelte/server";
import { expect, it } from "vitest";
import MoveItemsDialog from "./MoveItemsDialog.svelte";
import type { ExhibitMeta } from "./store.js";

const exhibit = (slug: string, title: string, more: Partial<ExhibitMeta> = {}) => ({ id: `ex-${slug}`, slug, title, objects: [], ...more }) as ExhibitMeta;
const letters = exhibit("letters", "Letters", { sections: [{ id: "s", title: "Dawn", objectId: "a" }] });
const at = (slug: string, ...ids: string[]) => ids.map((objectId) => ({ slug, objectId }));
const dialog = (items: ReturnType<typeof at>, exhibits: ExhibitMeta[], published = false) => render(MoveItemsDialog, { props: { items, exhibits, published, onmove: async () => null, onclose: () => {} } }).body;
const choices = (body: string) => [...body.matchAll(/<option[^>]*>([^<]*)/g)].map((m) => m[1]);

it("offers the other exhibits by name, tells two of the same name apart, and does not offer the one the items are in", () => {
  const body = dialog(at("letters", "a", "b"), [letters, exhibit("map-2", "Map"), exhibit("map", "Map"), exhibit("atlas", "Atlas")]);
  expect(choices(body)).toEqual(["Choose an exhibit", "New exhibit…", "Atlas", "Map (map-2)", "Map (map)"]);
  expect(body).toContain("Section “Dawn” shows these items. The section stays, without them.");
});

it("offers each exhibit when the items come from more than one", () => {
  expect(choices(dialog([...at("letters", "a"), ...at("map", "b")], [letters, exhibit("map", "Map")]))).toEqual(["Choose an exhibit", "New exhibit…", "Letters", "Map"]);
});

it("asks for a title at once when there is no other exhibit", () => {
  const body = dialog(at("letters", "b"), [letters]);
  expect(body).not.toContain("<select");
  expect(body).toContain("Title of the new exhibit");
  expect(body).not.toContain("The section stays");
});

it("says before the act what the next publish removes from the website", () => {
  expect(dialog(at("letters", "a"), [letters], true)).toContain("The next publish removes the old web addresses of these items from your website");
  expect(dialog(at("letters", "a"), [letters])).toContain("If these items are on a website");
});
