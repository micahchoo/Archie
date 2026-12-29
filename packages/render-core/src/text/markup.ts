// Which values of a IIIF item are HTML, and what a search reads in them. Apart from given-value.ts, which finds the links
// too, because Studio's first page searches and shows none.

export const TAGS = "a|abbr|b|blockquote|br|cite|dd|div|dl|dt|em|h[1-6]|i|img|li|ol|p|q|s|small|span|strong|sub|sup|table|tbody|td|th|thead|tr|u|ul";
/** The test of the standard: the first character is "<" and the last is ">". A description that an author typed with a
 *  "<b>" in it stays as typed. An element that HTML has must be there too, because a person can write "<unknown>". */
const AN_ELEMENT = new RegExp(`</?(?:${TAGS})(?=[\\s/>])`, "i");
export const BLOCK_TAGS = "blockquote|d[dlt]|div|h[1-6]|li|ol|p|table|tr|ul";
/** A client must remove these with what is in them. */
export const NOT_SHOWN = "script|style|object|form|input|iframe|template|svg|math|textarea|select|button";
/** Up to the end of its mark. A mark that never ends stops at the next one, so each letter is read once or twice. */
export const ATTRIBUTES = `(?:"[^"]*"|'[^']*'|[^'"<>])*`;

const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", middot: "·", bull: "•", times: "×", deg: "°", pound: "£", sect: "§",
};
export const readEntities = (text: string): string => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi, (whole, ten?: string, hex?: string, name?: string) => {
  if (name) return NAMED[name] ?? whole;
  const code = ten ? Number(ten) : parseInt(hex!, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
});

export function isMarkup(value: string): boolean {
  const text = value.trim();
  return text.startsWith("<") && text.endsWith(">") && AN_ELEMENT.test(text);
}

/** One that never ends takes the rest, so each letter is read once. */
const GONE = new RegExp(`<!--[^]*?(?:-->|$)|<!\\[CDATA\\[[^]*?(?:\\]\\]>|$)|<(${NOT_SHOWN})\\b[^>]*>[^]*?(?:</\\1\\s*>|$)`, "gi");
const BREAK = new RegExp(`</?(?:br|${BLOCK_TAGS})(?=[\\s/>])${ATTRIBUTES}>`, "gi"), MARK = new RegExp(`</?(?:${TAGS}|${NOT_SHOWN})(?=[\\s/>])${ATTRIBUTES}>`, "gi");
/** The words of a value on one line, for a search. As it is when it has no HTML. */
export const valueWords = (value: string): string => (isMarkup(value) ? readEntities(value.replace(GONE, "").replace(BREAK, " ").replace(MARK, "")).replace(/\s+/g, " ").trim() : value);
