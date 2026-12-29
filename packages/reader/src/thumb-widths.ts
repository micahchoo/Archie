import { smallPicture, type AObject } from "@render/core";

/**
 * How wide a thumbnail an image service is asked for: one answer for each exhibit, so that no picture is downloaded in
 * two sizes. The first page to draw an exhibit's thumbnails decides. Kept with the reader, because the shell remounts an
 * exhibit for a link, and the browser's cache outlives that.
 */
export function createThumbWidths(allows: (url: string) => boolean) {
  const decided = new Map<string, number>();
  const decide = (slug: string, wanted: number): number => {
    const width = decided.get(slug) ?? wanted;
    decided.set(slug, width);
    return width;
  };
  return {
    /** Some thumbnails of this exhibit are in the browser. */
    drawn: (slug: string): boolean => decided.has(slug),
    forCards: (slug: string): number => decide(slug, 480),
    /** The item column's plate is 88 px, so 240 px is enough. */
    forColumn: (slug: string): number => decide(slug, 240),
    /** The width that is decided, or the smallest. It decides nothing. */
    width: (slug: string): number => decided.get(slug) ?? 240,
    /** What the canvas shows until the picture is here. It decides nothing: after a link to an item the column
     *  still waits for that item, and then asks for this same size. */
    small(slug: string, object: AObject) {
      const small = smallPicture(object, decided.get(slug) ?? 240);
      return small && allows(small.url) ? small : undefined;
    },
  };
}
