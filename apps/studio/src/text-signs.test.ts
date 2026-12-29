import { expect, it } from "vitest";
import { renderMarkdown } from "@render/core";
import { TEXT_SIGNS } from "./text-signs.js";

it("each sign makes for the visitor what the help says", () => {
  const made = TEXT_SIGNS.map(({ typed }) => renderMarkdown(`Before.\n\n${typed.replace("…", "example.org")}\n\nAfter.`));
  const tags = ["<h2>Heading</h2>", "<ul><li>First</li><li>Second</li></ul>", "<ol><li>First</li><li>Second</li></ol>", "<strong>bold</strong>", "<em>italic</em>", 'href="https://example.org"', "<blockquote>"];
  tags.forEach((tag, i) => expect(made[i]).toContain(tag));
  expect(tags).toHaveLength(TEXT_SIGNS.length);
});
