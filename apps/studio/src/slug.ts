/** Lowercase, non-alphanumerics to single dashes, trimmed; `fallback` when nothing survives. Exhibit
 *  slugs are stored on disk and in published URLs, so the output for a given title must not change. */
export function slugify(text: string, fallback: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
}

/** The address that `typed` can be. A letter with a mark becomes the letter: here nobody has the result yet. "" when
 *  nothing survives. */
export const typedAddress = (typed: string): string => slugify(typed.normalize("NFKD").replace(/\p{M}/gu, ""), "");

/** Was this address made from this title, with a number when it was in use? Then there is no other to offer. */
export function isFromTitle(slug: string, title: string): boolean {
  const base = slugify(title, "exhibit");
  return slug === base || (slug.startsWith(`${base}-`) && /^\d+$/.test(slug.slice(base.length + 1)));
}

/** Why the exhibit at `own` cannot have the address `slug`, for the person. Null: it can. An exhibit that moved keeps its
 *  first address closed (ADR-0031), but it can go back to it. `hasFiles`: something is stored there. */
export function addressRefusal(slug: string, own: string, exhibits: readonly { id: string; slug: string; title: string }[], hasFiles: (slug: string) => boolean = () => false): string | null {
  if (slug === "") return "Use the letters a to z, numbers and hyphens.";
  if (slug === own) return null;
  const others = exhibits.filter((e) => e.slug !== own);
  const has = others.find((e) => e.slug === slug);
  if (has) return `“${has.title}” has this address. Choose another one.`;
  const had = others.find((e) => e.id === `ex-${slug}`);
  if (had) return `This was the first address of “${had.title}”. Choose another one.`;
  // openExhibitAnnotationsDir in store.ts keeps "sample" for the oldest libraries.
  return slug === "sample" || hasFiles(slug) ? "Archie has other files at this address. Choose another one." : null;
}
