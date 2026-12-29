// The one-file reader is put together at the export (packages/archie-viewer/src/one-file.ts). That it opens a library from
// a disk is a browser's test: element.spec.ts of the viewer.
import { Script } from "node:vm";
import { expect, it } from "vitest";
import { oneFile } from "@render/archie-viewer/one-file";
import { oneFileReader } from "./fake-reader-files.js";

it("the committed reader and its libraries make one classic script, with their licences", async () => {
  const whole = await oneFileReader();
  expect(() => new Script(whole)).not.toThrow(); // it does not run it
  expect(whole).toMatch(/^\/\*! Archie reader \*\/\n/);
  expect(whole.match(/openseadragon \d+\.\d+\.\d+/g)?.length).toBe(1);
  expect(whole).toContain("http://openseadragon.github.io/license/");
});

it("a part runs when it is asked for, once, and gets what it imports", async () => {
  const parts: Record<string, string> = {
    "helper.js": '/*! Archie reader */\nlet n=0;var up=()=>++n;export{up as a};\n',
    "library.js": '/*! Archie reader */\nimport{a as r}from"./helper.js";var t={runs:r()},$="$&";export{t as default,$};\n/*! Bundled license: free */\n',
  };
  const bundle = '/*! Archie reader */\n/*needs ["helper.js","library.js"]*/\nsaid.push("start");const get=()=>archieParts["library.js"]();said.push(get().default.runs,get().default.runs,get().$);';
  const said: unknown[] = [];
  new Function("said", await oneFile(bundle, async (name) => parts[name]!))(said);
  expect(said).toEqual(["start", 1, 1, "$&"]);
});

it("a bundle that has all is left alone, and a part of another form stops the export", async () => {
  expect(await oneFile("whole", async () => { throw new Error("nothing to read"); })).toBe("whole");
  await expect(oneFile('/*! Archie reader */\n/*needs ["a.js"]*/\n', async () => "export default 1;")).rejects.toThrow("a.js does not end with its exports");
});
