import { expect, it } from "vitest";
import { createFetchAhead } from "./fetch-ahead.js";

/** Every address that the pictures got, in turn. "" ends a download. */
function watched() {
  const asked: string[] = [];
  const ahead = createFetchAhead(() => ({ set src(url: string) { asked.push(url); } }) as HTMLImageElement);
  return { asked, ahead };
}

it("asks for the next picture once, however often it is told", () => {
  const { asked, ahead } = watched();
  ahead("b", "a");
  ahead("b", "a");
  expect(asked).toEqual(["b"]);
});

it("a step to that picture does not stop it, and the one after it comes when that one is told", () => {
  const { asked, ahead } = watched();
  ahead("b", "a");
  ahead(undefined, "b"); // on the screen, and not sharp yet
  ahead("c", "b");
  expect(asked).toEqual(["b", "c"]);
});

it("a jump to another picture stops it", () => {
  const { asked, ahead } = watched();
  ahead("b", "a");
  ahead(undefined, "e");
  expect(asked).toEqual(["b", ""]);
  ahead("f", "e");
  expect(asked).toEqual(["b", "", "f"]);
});

it("a jump that is told together with its next picture stops it too", () => {
  const { asked, ahead } = watched();
  ahead("b", "a");
  ahead("f", "e");
  expect(asked).toEqual(["b", "", "f"]);
});

it("leaving stops it, also when it is the picture that was on the screen", () => {
  const { asked, ahead } = watched();
  ahead("b", "a");
  ahead(undefined, undefined);
  expect(asked).toEqual(["b", ""]);
  ahead(undefined, undefined);
  expect(asked).toEqual(["b", ""]);
});

it("asks as the canvas does, and after what the page needs now", () => {
  const picture = {} as HTMLImageElement;
  createFetchAhead(() => picture)("b", "a");
  expect(picture).toEqual({ crossOrigin: "anonymous", fetchPriority: "low", src: "b" });
});
