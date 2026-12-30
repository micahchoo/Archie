import { foldForSearch } from "@render/core";

/** Lowercase, non-alphanumerics to single dashes, trimmed; `fallback` when nothing survives. The addresses
 *  of an earlier Archie were made with this, and are compared with it: the output for a given text must not change. */
export function slugify(text: string, fallback: string): string {
  return text.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || fallback;
}

/** The same for a name that is made now: each letter becomes the ones that a person types for it, "Straße" "strasse" and
 *  "Łódź" "lodz". "ä" becomes "a": only German writes "ae" for it, and nothing says that a title is German. WordPress does
 *  so too (`remove_accents` in wp-includes/formatting.php), but for "ß", where it writes "s" outside German. */
export const plainName = (text: string, fallback: string): string => slugify(foldForSearch(text), fallback);
/** Each address that this text can have got, from this Archie or an earlier one. */
export const addressesOf = (text: string): string[] => [...new Set([slugify(text, ""), plainName(text, "")])].filter(Boolean);

/** The address that `typed` can be. "" when nothing survives. */
export const typedAddress = (typed: string): string => plainName(typed, "");

/** An address is the name of a folder too, in the store, in a linked folder and in a website. A disk takes 255 bytes for a
 *  name, and Windows 260 characters for a whole path. `folderNameFor` in folder-place.ts has the same limit. */
export const LONGEST_ADDRESS = 80;
/** An address that is too long loses its last words, or letters when it is one word. */
const cut = (slug: string): string => (slug.length <= LONGEST_ADDRESS ? slug : slug.slice(0, LONGEST_ADDRESS + 1).replace(/(?!^)-[^-]*$/, "").slice(0, LONGEST_ADDRESS));
/** What a new exhibit with this title gets as its address, when that is free. */
export const addressOfTitle = (title: string): string => cut(plainName(title, "exhibit"));
/** What the address field offers for a title. "" when nothing survives. */
export const offeredAddress = (title: string): string => cut(typedAddress(title));

/** Was this address made from this title, with a number when it was in use? Then there is no other to offer. */
export function isFromTitle(slug: string, title: string): boolean {
  return [slugify, plainName].some((made) => {
    const long = made(title, "exhibit"), base = slug.startsWith(long) ? long : cut(long);
    return slug === base || (slug.startsWith(`${base}-`) && /^\d+$/.test(slug.slice(base.length + 1)));
  });
}

/** Why the exhibit at `own` cannot have the address `slug`, for the person. Null: it can. An exhibit that moved keeps its
 *  first address closed (ADR-0031), but it can go back to it. `hasFiles`: something is stored there. */
export function addressRefusal(slug: string, own: string, exhibits: readonly { id: string; slug: string; title: string }[], hasFiles: (slug: string) => boolean = () => false): string | null {
  if (slug === "") return "Use the letters a to z, numbers and hyphens.";
  if (slug === own) return null;
  if (slug.length > LONGEST_ADDRESS) return `This address has ${slug.length} characters. Use ${LONGEST_ADDRESS} at most.`;
  const others = exhibits.filter((e) => e.slug !== own);
  const has = others.find((e) => e.slug === slug);
  if (has) return `“${has.title}” has this address. Choose another one.`;
  const had = others.find((e) => e.id === `ex-${slug}`);
  if (had) return `This was the first address of “${had.title}”. Choose another one.`;
  // openExhibitAnnotationsDir in store.ts keeps "sample" for the oldest libraries.
  return slug === "sample" || hasFiles(slug) ? "Archie has other files at this address. Choose another one." : null;
}
