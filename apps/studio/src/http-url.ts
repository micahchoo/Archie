/** Is this string, trimmed, a well-formed http(s) URL? False for empty, junk, `javascript:` and `data:`. */
export function isHttpUrl(value: string): boolean {
  try {
    const { protocol } = new URL(value.trim());
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}
