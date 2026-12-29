/**
 * May this address, out of a library, become a link? Only http and https may: a library can come from a stranger, and a
 * `javascript:` address runs in the site that shows it. The browser's own parser decides, so a scheme that is hidden by
 * capitals, spaces or line breaks is seen for what it is. Links in prose go through `sanitizeHtml`, and the address of a
 * picture or a recording runs nothing.
 */
export function isHttpUrl(value: unknown): boolean {
  // An import asks this for each cell and each item, and the parser is slow: 2 s for 5,000 rows. No scheme is without ":".
  if (typeof value !== "string" || !value.includes(":")) return false;
  try {
    return /^https?:$/.test(new URL(value.trim()).protocol);
  } catch {
    return false;
  }
}

/**
 * A web address in text that somebody wrote. The mark that ends a sentence, or closes a bracket that was open before it,
 * is not part of it. A pair of brackets is: …/wiki/Mercury_(planet)
 */
export const WEB_ADDRESS = /https?:\/\/(?:\([^\s<>"()]*\)|[^\s<>"()])*(?:\([^\s<>"()]*\)|[^\s<>"().,;:!?\]])/;
