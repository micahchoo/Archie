// Every field where a person can write takes the direction of what is in it. In a field without this, an Arabic title
// had its full stop at the wrong end, and a writer could move it by hand, so that visitors saw it wrong.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const TAG = /<(input|textarea|div)\b(?:[^>"'{]|"[^"]*"|'[^']*'|=>|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*>/g;
/** The fields for words in a component. A number, a file, a choice and a password are not words. */
const fieldsOf = (code: string) => (code.replace(/<script[^]*?<\/script>|<!--[^]*?-->/g, "").match(TAG) ?? [])
  .filter((tag) => (tag.startsWith("<div") ? /\bcontenteditable\b/.test(tag) : /^<textarea|\btype="(text|search|url)"/.test(tag) || !/\btype=/.test(tag)));

it("gives every field for words the direction of its own text", () => {
  const here = new URL(".", import.meta.url), all: string[] = [], without: string[] = [];
  for (const file of readdirSync(here, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".svelte"))) {
    const code = readFileSync(new URL(file, here), "utf8");
    const fields = fieldsOf(code);
    // A field that the search above cannot read would pass unseen.
    expect(fields.length, file).toBe(fieldsOf(code.replace(/=>/g, "").replace(/\{[^{}]*\}/g, "")).length);
    all.push(...fields);
    without.push(...fields.filter((tag) => !/\sdir="auto"/.test(tag)).map((tag) => `${file}: ${tag.replace(/\s+/g, " ").slice(0, 90)}`));
  }
  expect(all.length).toBeGreaterThan(40);
  expect(without).toEqual([]);
});
