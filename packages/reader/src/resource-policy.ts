import type { AObject } from "@render/core";

/** Resource permission is independent of markup sanitization. Offline permits embedded bytes only. */
export class ResourcePolicy {
  constructor(readonly offline = false) {}

  allows(url: string): boolean {
    const value = url.trim();
    if (this.offline) return /^(blob:|data:)/i.test(value);
    const scheme = /^([a-z][a-z\d+.-]*):/i.exec(value)?.[1]?.toLowerCase();
    return value.length > 0 && (!scheme || ["http", "https", "blob", "data"].includes(scheme));
  }

  /** The same prose as HTML text, without what may not load. */
  prose(html: string): string {
    if (!this.offline) return html;
    const box = document.createElement("div");
    box.append(this.html(document, html));
    return box.innerHTML;
  }

  /** Filter sanitized prose in an inert template, BEFORE any resource reaches a live DOM sink. */
  html(doc: Document, html: string): DocumentFragment {
    const template = doc.createElement("template");
    template.innerHTML = html;
    if (this.offline) {
      for (const node of template.content.querySelectorAll("*")) {
        if (node.matches("style, link, iframe, object, embed")) { node.remove(); continue; }
        for (const attr of [...node.attributes]) {
          const name = attr.name.toLowerCase();
          if (["style", "srcset", "imagesrcset", "ping", "background"].includes(name) ||
              (["src", "poster", "data", "xlink:href"].includes(name) && !this.allows(attr.value)) ||
              (name === "href" && node.localName !== "a" && !attr.value.startsWith("#") && !this.allows(attr.value))) {
            node.removeAttribute(attr.name);
          }
        }
      }
    }
    return template.content;
  }
}

/** Removing a media node alone does not stop playback or cancel its download. */
export function releaseMedia(host: ParentNode): void {
  for (const image of host.querySelectorAll("img")) {
    image.removeAttribute("src");
    image.removeAttribute("srcset");
  }
  for (const media of host.querySelectorAll<HTMLMediaElement>("audio, video")) {
    media.pause();
    media.removeAttribute("src");
    media.removeAttribute("poster");
    for (const source of media.querySelectorAll("source")) source.removeAttribute("src");
    media.load();
  }
}

/** A source is REMOTE if it fetches over the network. `blob:` and `data:` are in-document (embedded
 *  assets the portable load minted) and are always allowed; everything else (http/https/IIIF info.json,
 *  protocol-relative) is remote. A structured tileSource is remote unless every URL in it is blob/data. */
export function isRemoteSource(object: Pick<AObject, "source" | "tileSource">): boolean {
  const policy = new ResourcePolicy(true);
  const local = (u: string): boolean => policy.allows(u);
  // A structured xyz/dzi descriptor overrides the source string (model.ts): classify by its URLs.
  const ts = object.tileSource as { url?: string; infoUrl?: string; template?: string; filesPath?: string } | undefined;
  if (ts) {
    const urls = [ts.url, ts.infoUrl, ts.template, ts.filesPath].filter((u): u is string => typeof u === "string");
    return urls.length === 0 ? !local(object.source) : urls.some((u) => !local(u));
  }
  return !local(object.source);
}

/** `use:` this on a player: it stops, and its download too, when it leaves the page. */
export function releaseWithView(media: HTMLMediaElement): { destroy(): void } {
  return { destroy() { media.pause(); media.removeAttribute("src"); media.load(); } };
}
