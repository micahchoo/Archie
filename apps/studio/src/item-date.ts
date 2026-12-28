// When an item is from, for the order by date on the Items page. A date is free text ("c. 1890", "3 May 1887"), and it
// stays so: this only finds a number to sort by.
// Tropy parses its dates with the `edtf` package (tropy/src/format.js) and shows what that refuses as it was typed.
// EDTF has no "c. 1890" and no "3 May 1887", which is how people here write, so it would leave most items undated.
import type { MetadataEntry } from "@render/core";

interface Dated { metadata?: readonly MetadataEntry[] | undefined }

const MONTHS = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?", "sept?(?:ember)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
const MONTH = `\\b(${MONTHS.join("|")})\\b\\.?`;
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?\\b";
const monthOf = (word: string) => MONTHS.findIndex((m) => new RegExp(`^${m}$`).test(word)) + 1;

/** A number that grows with time: the first year, then the month and the day when they are clear. Undefined: no year. */
export function dateKey(text: string): number | undefined {
  const t = text.toLowerCase();
  const bc = /(\d{1,4})\s*b\.?\s*c\b/.exec(t);
  if (bc) return -Number(bc[1]) * 10000;
  const year = /(?<!\d)\d{4}(?!\d)/.exec(t);
  if (!year) {
    const century = /\b(\d{1,2})(?:st|nd|rd|th)\s+(?:century|c\.)/.exec(t);
    return century ? (Number(century[1]) - 1) * 1_000_000 : undefined;
  }
  const before = t.slice(0, year.index), after = t.slice(year.index + 4);
  const key = (month = 0, day = 0) => Number(year[0]) * 10000 + (month <= 12 ? month * 100 + (month && day <= 31 ? day : 0) : 0);
  // "12/6/1899" is June or December. Only the order that starts with the year says which.
  const iso = /^[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?!\d)/.exec(after);
  if (iso) return key(Number(iso[1]), Number(iso[2] ?? 0));
  // Next to the year, or it can be the month of another one ("1886 to May 1887").
  const dayMonth = new RegExp(`(?:${DAY}\\s+(?:of\\s+)?)?${MONTH},?\\s*$`).exec(before);
  if (dayMonth) return key(monthOf(dayMonth[2]!), Number(dayMonth[1] ?? 0));
  const monthDay = new RegExp(`${MONTH}\\s+${DAY},?\\s*$`).exec(before) ?? new RegExp(`^,?\\s+${MONTH}(?:\\s+${DAY})?`).exec(after);
  return monthDay ? key(monthOf(monthDay[1]!), Number(monthDay[2] ?? 0)) : key();
}

/** The item's date as it was written, "" without one. A collection of another museum brings it as a field that is only called Date. */
export function dateOf({ metadata = [] }: Dated): string {
  const entry = metadata.find((m) => m.property === "dcterms:date")
    ?? metadata.find((m) => m.property === undefined && m.label?.trim().toLowerCase() === "date")
    ?? metadata.find((m) => m.property === "dcterms:created");
  return entry?.value.trim() ?? "";
}

/** Oldest first. What has no date that can be read comes last, and what is equal keeps the order it came in. */
export function byDate<T extends Dated>(items: readonly T[]): T[] {
  return items.map((o) => ({ o, key: dateKey(dateOf(o)) ?? Infinity }))
    .sort((a, b) => (a.key === b.key ? 0 : a.key - b.key)).map(({ o }) => o);
}
