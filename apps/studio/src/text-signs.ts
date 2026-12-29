// The signs that make a format in a text: in a note, in a section and in the wall text of a reading. The help at the
// field (TextSigns.svelte) and the window with the shortcuts show the same list. text-signs.test.ts holds it against
// what a visitor gets.
export const TEXT_SIGNS: readonly { typed: string; makes: string }[] = [
  { typed: "## Heading", makes: "A heading. Put it on its own line" },
  { typed: "- First\n- Second", makes: "A list" },
  { typed: "1. First\n2. Second", makes: "A list with numbers" },
  { typed: "**bold**", makes: "Bold" },
  { typed: "*italic*", makes: "Italic" },
  { typed: "[words](https://…)", makes: "A link" },
  { typed: "> Somebody's words", makes: "A quotation" },
];
