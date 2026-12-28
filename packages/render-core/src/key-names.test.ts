import { expect, it } from "vitest";
import { shownKeys } from "./index.js";

it.each([
  ["MacIntel", "⌘K", "⌘K"], ["iPad", "⇧⌘Z", "⇧⌘Z"],
  ["Linux x86_64", "⌘K", "Ctrl+K"], ["Win32", "⇧⌘Z", "Ctrl+Shift+Z"], ["Win32", "⌫", "Backspace"], ["Linux x86_64", "[ ]", "[ ]"],
])("on %s the keys %s are shown as %s", (platform, keys, shown) => {
  expect(shownKeys(keys, platform)).toBe(shown);
});
