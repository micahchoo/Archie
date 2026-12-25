/** Lowercase, non-alphanumerics to single dashes, trimmed; `fallback` when nothing survives. Exhibit
 *  slugs are stored on disk and in published URLs, so the output for a given title must not change. */
export function slugify(text: string, fallback: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
}
