// The start screen has to be readable when the app's stylesheet does not come, so index.html repeats some colours.
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("the start screen has only colours that tokens.css has", () => {
  const colours = (file: string) => new Set(readFileSync(file, "utf8").toLowerCase().match(/#[0-9a-f]{6}\b/g));
  const shared = colours("../../packages/render-core/src/tokens.css");
  expect([...colours("index.html")].filter((c) => !shared.has(c))).toEqual([]);
});
