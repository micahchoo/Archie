// The description, the credit and each fact of a IIIF item can have some HTML in it, and Archie keeps such a value as the
// museum gave it. A person reads its words and its links.
//
// IIIF Presentation 3, "HTML Markup in Property Values", says what a client must remove, and lets it remove each tag. The
// result here is words and addresses, never HTML, so there is nothing for a cleaner to miss, and the static pages and
// Studio do not have to load one.
import { isHttpUrl } from "../url/http-url.js";

export interface ValuePart { text: string; href?: string }

const TAGS = "a|abbr|b|blockquote|br|cite|dd|div|dl|dt|em|h[1-6]|i|img|li|ol|p|q|s|small|span|strong|sub|sup|table|tbody|td|th|thead|tr|u|ul";
/** The test of the standard: the first character is "<" and the last is ">". A description that an author typed with a
 *  "<b>" in it stays as typed. An element that HTML has must be there too, because a person can write "<unknown>". */
const AN_ELEMENT = new RegExp(`</?(?:${TAGS})(?=[\\s/>])`, "i");
const NOT_SHOWN = "script|style|object|form|input|iframe|template|svg|math|textarea|select|button";
const MARK = new RegExp(`<(?:(!--|!\\[CDATA\\[|\\?)|(/?)(${TAGS}|${NOT_SHOWN})(?=[\\s/>])((?:"[^"]*"|'[^']*'|[^'"<>])*)>)`, "gi");
const ENDS: Record<string, string> = { "!--": "-->", "![cdata[": "]]>", "?": "?>" };
const [BLOCK, HIDDEN] = [/^(?:blockquote|d[dlt]|div|h\d|li|ol|p|table|tr|ul)$/, new RegExp(`^(?:${NOT_SHOWN})$`)];

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", middot: "·", bull: "•", times: "×", deg: "°", pound: "£", sect: "§",
};
const readEntities = (text: string): string => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (whole, ten?: string, hex?: string, name?: string) => {
  if (name) return NAMED[name] ?? whole;
  const code = ten ? Number(ten) : parseInt(hex!, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});
const attribute = (attributes: string, name: string): string => {
  const [, ...said] = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'/]+))`, "i").exec(attributes) ?? [];
  return readEntities(said.find((v) => v !== undefined) ?? "").trim();
};

export function isMarkup(value: string): boolean {
  const text = value.trim();
  return text.startsWith("<") && text.endsWith(">") && AN_ELEMENT.test(text);
}

/** The words in their order, and where each link goes. A value without HTML is one part, as it was written. */
export function valueParts(value: string): ValuePart[] {
  if (!isMarkup(value)) return [{ text: value }];
  const parts: ValuePart[] = [];
  let at = 0, link: { href: string; empty: boolean } | null = null;
  const add = (text: string) => {
    if (!text) return;
    if (link && text.trim()) link.empty = false;
    const last = parts.at(-1), href = link?.href;
    if (last && last.href === href) last.text += text;
    else parts.push({ text, ...(href ? { href } : {}) });
  };
  const endLink = () => { if (link?.empty) add(link.href); link = null; };
  const words = (to: number) => add(readEntities(value.slice(at, to).replace(/[ \t\r\n]+/g, " ")));
  const lower = value.toLowerCase();
  /** After the mark that ends this, or the end of the text. */
  const after = (end: string, from: number) => { const found = lower.indexOf(end, from); return found < 0 ? value.length : found + end.length; };

  MARK.lastIndex = 0;
  for (let mark = MARK.exec(value); mark; mark = MARK.exec(value)) {
    const [whole, opaque, close, name = "", attributes = ""] = mark, tag = name.toLowerCase();
    words(mark.index);
    at = mark.index + whole.length;
    if (opaque) at = after(ENDS[opaque.toLowerCase()]!, at);
    else if (HIDDEN.test(tag)) { if (!close && tag !== "input" && !attributes.endsWith("/")) at = after(">", after(`</${tag}`, at)); }
    else if (tag === "br") add("\n");
    else if (BLOCK.test(tag)) add("\n");
    else if (tag === "img") add(attribute(attributes, "alt"));
    else if (tag === "a") {
      endLink();
      const href = close ? "" : attribute(attributes, "href");
      if (isHttpUrl(href) || /^mailto:/i.test(href)) link = { href, empty: true };
    }
    MARK.lastIndex = at;
  }
  words(value.length);
  endLink();

  // A break takes the spaces beside it, also those in the part before.
  let before = "\n\n";
  const tidy = parts.map((part) => {
    let text = part.text.replace(/ *\n */g, "\n");
    if (/[ \n]$/.test(before)) text = text.replace(/^ +/, "");
    if (/\n\n$/.test(before)) text = text.replace(/^\n+/, "");
    else if (before.endsWith("\n")) text = text.replace(/^\n+/, "\n");
    text = text.replace(/\n{3,}/g, "\n\n");
    if (text) before = text;
    return { ...part, text };
  }).filter((part) => part.text);
  const last = tidy.at(-1);
  if (last) last.text = last.text.trimEnd();
  return tidy.filter((part) => part.text);
}

/** An item as a visitor's search reads it: the words of each value, on one line. Not in `itemWords`, which Studio's first
 *  page loads. */
export function asRead<T extends { summary?: string | undefined; metadata?: readonly { value: string }[] | undefined }>(item: T): T {
  const read = (value: string) => (isMarkup(value) ? valueText(value).replace(/\s+/g, " ") : value);
  return { ...item, ...(item.summary ? { summary: read(item.summary) } : {}), ...(item.metadata ? { metadata: item.metadata.map((m) => ({ ...m, value: read(m.value) })) } : {}) };
}

/** The words only: for a citation, a search, or what a search engine shows. */
export const valueText = (value: string): string => (isMarkup(value) ? valueParts(value).map((part) => part.text).join("") : value);
