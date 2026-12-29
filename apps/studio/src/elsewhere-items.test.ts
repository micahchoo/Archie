import { expect, it } from "vitest";
import { elsewhereIn, elsewhereText, notInText } from "./elsewhere-items.js";

const map = { id: "m", label: "Northumbria", source: "https://t.example/{z}/{x}/{y}.png", tileSource: { kind: "xyz" as const, template: "https://t.example/{z}/{x}/{y}.png", maxZoom: 9 } };
const page = { id: "p", label: "Page 3", source: "https://iiif.example/3/info.json" };
const talk = { id: "t", label: "Talk", source: "https://a.example/talk.mp3", mediaType: "sound" as const };
const own = [{ id: "a", label: "Scan", source: "/assets/a.jpg" }, { id: "b", label: "Dot", source: "data:image/png;base64,AA" }];
const find = (objects: object[], sections: object[] = []) => elsewhereIn([{ slug: "box", objects: [...own, ...objects], sections }] as never);

it("knows the items that have no file in the library, and the sections that show them", () => {
  expect(find([map, page, talk], [{ title: "The coast", objectId: "m" }, { title: "Scan", objectId: "a" }, { title: "", objectId: "m" }])).toEqual([
    { slug: "box", label: "Northumbria", kind: "map", sections: ["The coast", "Untitled"] }, { slug: "box", label: "Page 3", kind: "picture", sections: [] }, { slug: "box", label: "Talk", kind: "recording", sections: [] },
  ]);
  expect(find([])).toEqual([]);
});
it("says before a copy what no copy holds, and what a person can do", () => {
  expect(elsewhereText(find([map], [{ title: "The coast", objectId: "m" }]))).toBe("The map “Northumbria” (section “The coast”) is on another server, so no copy holds it. The one file to read never shows it. The other copies show it only with internet. To have it in a copy, add a picture of the map, with its credit, from your computer. Then choose that picture in the section.");
  expect(elsewhereText(find([talk]))).toContain("To have it in a copy, add the file itself from your computer.");
  expect(elsewhereText(find([map, page, talk, { ...page, label: "Page 4" }, { ...page, label: "Page 5" }], [{ title: "A", objectId: "p" }]))).toBe("5 items are on other servers, so no copy holds them: the map “Northumbria”, the picture “Page 3” (section “A”), the recording “Talk” and 2 more. The one file to read never shows them. The other copies show them only with internet. To have them in a copy, add a picture of the map, with its credit, and the other files themselves, from your computer. Then choose those in the sections.");
  expect(elsewhereText([])).toBeNull();
});
it("says after it what this copy lacks", () => {
  expect(notInText(find([map]), "one-file")).toBe("Not in this file: the map “Northumbria”. It is on another server, and this file never shows it, also with internet.");
  expect(notInText(find([map, page]), "other")).toBe("Not in this copy: the map “Northumbria” and the picture “Page 3”. They are on other servers, so people see them only with internet.");
  expect(notInText([], "other")).toBeNull();
});
