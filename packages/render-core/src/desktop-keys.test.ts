import { beforeEach, expect, it, vi } from "vitest";
import { desktopKeys } from "./desktop-keys.js";

let said: string[];
beforeEach(() => { said = []; vi.useFakeTimers(); });
function press(key: object, { platform = "Linux x86_64", inField = false, taken = false } = {}) {
  const page = Object.assign(new EventTarget(), {
    navigator: { platform }, setTimeout: globalThis.setTimeout, print: () => said.push("print"), history: { go: (by: number) => said.push(`go ${by}`) },
  });
  desktopKeys(page as unknown as Window);
  if (taken) page.addEventListener("keydown", (e) => e.preventDefault());
  const e = Object.assign(new Event("keydown", { cancelable: true }), { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false }, key);
  Object.defineProperty(e, "target", { value: { closest: () => inField } });
  page.dispatchEvent(e);
  vi.runAllTimers();
  return said.splice(0);
}

it("prints and goes back and forward, as a browser does", () => {
  expect(press({ key: "p", ctrlKey: true })).toEqual(["print"]);
  expect(press({ key: "P", metaKey: true })).toEqual(["print"]);
  expect(press({ key: "ArrowLeft", altKey: true })).toEqual(["go -1"]);
  expect(press({ key: "ArrowRight", altKey: true })).toEqual(["go 1"]);
  expect(press({ key: "ArrowLeft", altKey: true }, { inField: true })).toEqual(["go -1"]);
});
it("leaves the key to a page that takes it, other keys, and the words of a field on a Mac", () => {
  expect(press({ key: "p", ctrlKey: true }, { taken: true })).toEqual([]);
  expect(press({ key: "ArrowLeft", altKey: true }, { taken: true })).toEqual([]);
  for (const key of [{ key: "p" }, { key: "p", ctrlKey: true, shiftKey: true }, { key: "ArrowLeft" }, { key: "ArrowUp", altKey: true }]) expect(press(key)).toEqual([]);
  expect(press({ key: "ArrowLeft", altKey: true }, { platform: "MacIntel", inField: true })).toEqual([]);
  expect(press({ key: "ArrowLeft", altKey: true }, { platform: "MacIntel" })).toEqual(["go -1"]);
});
