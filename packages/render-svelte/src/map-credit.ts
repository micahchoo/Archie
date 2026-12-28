import { isHttpUrl, WEB_ADDRESS, type TileSourceDescriptor } from "@render/core";

const LINKS = new RegExp(`(${WEB_ADDRESS.source}|OpenStreetMap)`);

/**
 * The credit of a map's maker, in parts to show one after the other. It is what the author typed, so it is text: a web
 * address in it is a link, and no markup is read. OpenStreetMap asks that its name leads to its terms
 * (osmfoundation.org/wiki/Licence/Attribution_Guidelines). Empty when there is nobody to name.
 */
export function mapCredit(source: TileSourceDescriptor | undefined): { text: string; href?: string }[] {
  const credit = source?.kind === "xyz" ? source.attribution?.trim() : undefined;
  if (!credit) return [];
  return credit.split(LINKS).map((text) =>
    text === "OpenStreetMap" ? { text, href: "https://www.openstreetmap.org/copyright" }
    : isHttpUrl(text) ? { text, href: text }
    : { text });
}
