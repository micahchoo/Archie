import { expect, it } from "vitest";
import { coverChoice } from "./cover-choice.js";
import type { ExhibitMeta, ObjectMeta } from "./store.js";

const item = (id: string, more: Partial<ObjectMeta> = {}): ObjectMeta => ({ id, label: id, source: `/assets/${id}.jpg`, ...more });
const exhibit = (objects: ObjectMeta[], coverItem?: string): ExhibitMeta => ({ id: "e", slug: "e", title: "E", objects, ...(coverItem ? { coverItem } : {}) });

it("says of each item whether it is the cover, or can be", () => {
  const all = [item("a"), item("b"), item("song", { mediaType: "sound" }), item("film", { mediaType: "video" }), item("away", { hidden: true })];
  const of = (coverItem?: string) => Object.fromEntries(all.map((o) => [o.id, coverChoice(exhibit(all, coverItem), o.id)]));
  expect(of()).toEqual({ a: "is", b: "can be", song: null, film: null, away: null });
  expect(of("b")).toMatchObject({ a: "can be", b: "is" });
});

it("offers nothing for the only item, which is the cover without a choice", () => {
  expect(coverChoice(exhibit([item("a")]), "a")).toBeNull();
});
