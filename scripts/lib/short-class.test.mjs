import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { shortClasses } from "./short-class.mjs";

test("a component's class does not depend on where the checkout stands", () => {
  const asked = [], hash = (text) => (asked.push(text), "abcdef");
  const file = "packages/render-svelte/src/Icon.svelte";
  shortClasses()({ hash, filename: file });
  shortClasses()({ hash, filename: fileURLToPath(new URL(`../../${file}`, import.meta.url)) }); // Vite's plugin gives this for a file outside the app
  assert.deepEqual(asked, [file, file]);
});
