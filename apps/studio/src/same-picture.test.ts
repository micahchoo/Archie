import { expect, it, vi } from "vitest";
import type { AObject } from "@render/core";

const { files, read } = vi.hoisted(() => {
  const files = new Map<string, string>();
  const read = (sub: string) => async (slug: string, name: string) => { const text = files.get(`${slug}/${sub}/${name}`); if (text === "BROKEN") throw new Error("the disk did not answer"); return text === undefined ? null : new Blob([text]); };
  return { files, read };
});
vi.mock("./asset-store.js", () => ({ readAssetBlob: read("assets"), readOriginalBlob: read("assets-original") }));
import { sameShownText, shownToo } from "./same-picture.js";

const item = (id: string, file: string, more: Partial<AObject> = {}) => ({ id, label: `Label ${id}`, source: file.startsWith("http") ? file : `/assets/${file}`, width: 40, height: 30, ...more }) as AObject;
const hidden = { hidden: true as const };
const box = (objects: AObject[]) => ({ slug: "box", title: "Box one", objects }), post = (objects: AObject[]) => ({ slug: "post", title: "Post", objects });
const found = async (...all: Parameters<typeof shownToo>) => (await shownToo(...all)).map((s) => `${s.label} > ${s.slug}/${s.objectId}`);

it("finds the same content under another name, and the same file elsewhere on the web, and never goes by the title", async () => {
  files.clear();
  files.set("post/assets/a.jpg", "photo").set("box/assets/b.jpg", "photo").set("box/assets/c.jpg", "other").set("box/assets/d.jpg", "photo");
  const mine = post([item("1", "a.jpg", hidden), item("2", "https://iiif.example/x/info.json", hidden)]);
  expect(await found([mine, box([item("3", "b.jpg"), item("4", "c.jpg", { label: "Label 1" }), item("5", "https://iiif.example/x/info.json"), item("6", "d.jpg", hidden)])])).toEqual(["Label 1 > box/3", "Label 2 > box/5", "Label 6 > box/3"]);
  expect(await found([mine, box([item("3", "b.jpg")])], (slug, id) => slug === "post" && id === "2")).toEqual([]); // asked about another item
});

it("knows it by the first file as well, also when one of the two was turned", async () => {
  files.clear();
  files.set("post/assets/a.jpg", "turned").set("post/assets-original/first.jpg", "camera").set("box/assets/b.jpg", "small").set("box/assets-original/x.jpg", "camera");
  expect(await found([post([item("1", "a.jpg", { ...hidden, originalName: "first.jpg", width: 30, height: 40 })]), box([item("3", "b.jpg", { provenance: { originalName: "x.jpg" } } as object)])])).toEqual(["Label 1 > box/3"]);
});

it("two maps from one service are not the same picture, and a file that cannot be read stops nothing", async () => {
  files.clear();
  files.set("post/assets/a.jpg", "photo").set("box/assets/b.jpg", "BROKEN").set("box/assets/c.jpg", "photo");
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const map = { tileSource: { kind: "xyz" } } as unknown as Partial<AObject>;
  expect(await found([post([item("1", "a.jpg", hidden), item("2", "https://tiles.example/{z}", { ...hidden, ...map })]), box([item("3", "b.jpg"), item("4", "c.jpg"), item("5", "https://tiles.example/{z}", map)])])).toEqual(["Label 1 > box/4"]);
  warn.mockRestore();
});

it("names the exhibits", () => {
  const at = (id: string, title: string) => ({ label: `L${id}`, id, slug: title, title, objectId: "x" });
  expect(sameShownText([at("1", "Box one")])).toBe("“L1” is also in “Box one”, and visitors see it there.");
  expect(sameShownText([at("1", "Box one"), at("2", "Maps"), at("2", "Box one")])).toBe("2 hidden items are also in “Box one” and “Maps”, and visitors see them there.");
  expect(sameShownText([])).toBeNull();
});
