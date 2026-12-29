import { expect, it } from "vitest";
import { keepMiddlePressOut } from "./middle-press.js";

const at = (tagName: string, link = false) => ({ tagName, closest: () => (link ? {} : null) });
function press(from: object, to = from, button = 1) {
  const heard: Record<string, (e: MouseEvent) => void> = {}, stopped: string[] = [];
  keepMiddlePressOut({ addEventListener: (type: string, on: (e: MouseEvent) => void) => { heard[type] = on; }, removeEventListener() {} } as unknown as Window);
  for (const [type, target] of [["mousedown", from], ["mouseup", to], ["auxclick", to]] as const) heard[type]!({ type, target, button, preventDefault: () => stopped.push(type) } as unknown as MouseEvent);
  return stopped;
}
it("a middle press that begins on the picture pastes nothing, also when it ends in the text", () => {
  expect(press(at("svg"))).toEqual(["mouseup", "auxclick"]);
  expect(press(at("svg"), at("TEXTAREA"))).toEqual(["mouseup", "auxclick"]);
});
it("one that begins in the text pastes, and one on a link opens its tab", () => {
  expect(press(at("TEXTAREA"))).toEqual([]);
  expect(press(at("SPAN", true))).toEqual(["mouseup"]);
});
it("the other buttons keep their meaning", () => expect(press(at("svg"), at("svg"), 2)).toEqual([]));
