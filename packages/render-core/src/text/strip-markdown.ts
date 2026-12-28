// Its own file, apart from sanitize.ts: Studio's first page needs this and must not load DOMPurify for it.

/** Markdown → plain text, for list snippets (block markdown can't live inside a <button>). */
export function stripMarkdown(md: string): string {
  if (typeof md !== "string") return "";
  return md
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")     // images
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")  // links → their text
    .replace(/[*_`#>~]/g, "")                 // emphasis / heading / quote / code markers
    .replace(/\s+/g, " ")
    .trim();
}
