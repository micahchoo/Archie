// The language of the words of a library, for `lang`: a screen reader takes its voice from it, and a browser its fonts.
import type { RightsFields } from "../model/model.js";

const nameOf = (code: string, locale: string) => new Intl.DisplayNames(locale, { type: "language", fallback: "none" }).of(code)?.toLowerCase();

/** The tag for `lang` (BCP 47) that a value of `dcterms:language` means: a code, or a name in English or in the language itself. */
function tagOf(value: string): string | undefined {
  const text = value.trim().toLowerCase();
  // A longer first part is a name: no language has such a code.
  if (/^[a-z]{2,3}(-[a-z0-9]+)*$/.test(text)) try { return Intl.getCanonicalLocales(text)[0]; } catch { return undefined; }
  for (let i = 0; i < 926; i++) {
    const code = (i + 370).toString(36);
    if (/^[a-z]{2}$/.test(code) && (nameOf(code, "en") === text || nameOf(code, code) === text)) return code;
  }
  return undefined;
}

/** The one language that the first of these levels names, or "": HTML's word for "not known". With two languages nobody
 *  can tell which text has which, so none is claimed.
 *  PRIOR ART: HTML, "The lang and xml:lang attributes"; W3C, "Declaring language in HTML". */
export function languageOf(...levels: (Pick<RightsFields, "metadata"> | undefined)[]): string {
  const said = levels.map((l) => (l?.metadata ?? []).filter((m) => m.property === "dcterms:language" && m.value.trim())).find((m) => m.length > 0) ?? [];
  const tags = new Set(said.map((m) => tagOf(m.value)));
  return tags.size === 1 ? [...tags][0] ?? "" : "";
}
