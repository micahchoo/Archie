// Its own file, apart from sanitize.ts: Studio's first page needs this and must not load DOMPurify for it.

/** Underscores mark words only from outside to outside of a word (CommonMark 6.2), so the name "DSC_1000" keeps its own. */
export const pairOf = (marks: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${marks}(?![\\s_])((?:(?!\\n\\s*\\n)[^])+?)(?<![\\s_])${marks}(?![\\p{L}\\p{N}_])`, "gu");

/** Markdown → plain text, for list snippets (block markdown can't live inside a <button>). */
export function stripMarkdown(md: string): string {
  if (typeof md !== "string") return "";
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")     // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")  // links → their text
    .replace(/[*`#>~]/g, "")                  // emphasis / heading / quote / code markers
    .replace(pairOf("___"), "$1").replace(pairOf("__"), "$1").replace(pairOf("_"), "$1")
    .replace(/\s+/g, " ")
    .trim();
}
