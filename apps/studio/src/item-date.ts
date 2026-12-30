// When an item is from, for the order by date on the Items page. A date is free text ("c. 1890", "3 May 1887"), and it
// stays so: this only finds a number to sort by.
// Tropy parses its dates with the `edtf` package (tropy/src/format.js) and shows what that refuses as it was typed.
// EDTF has no "c. 1890" and no "3 May 1887", which is how people here write, so it would leave most items undated.
import { plainDigits, valueWords, type MetadataEntry } from "@render/core";

interface Dated { metadata?: readonly MetadataEntry[] | undefined }

const MONTHS = ["jan(?:uary)?", "feb(?:ruary)?", "mar(?:ch)?", "apr(?:il)?", "may", "june?", "july?", "aug(?:ust)?", "sept?(?:ember)?", "oct(?:ober)?", "nov(?:ember)?", "dec(?:ember)?"];
const MONTH = `\\b(${MONTHS.join("|")})\\b\\.?`;
const DAY = "(\\d{1,2})(?:st|nd|rd|th)?\\b";
const DAY_MONTH = new RegExp(`(?:\\b${DAY}\\s+(?:of\\s+)?)?${MONTH},?\\s*$`);
const MONTH_DAY = new RegExp(`${MONTH}\\s+${DAY},?\\s*$`);
const AFTER_YEAR = new RegExp(`^,?\\s+${MONTH}(?:\\s+${DAY})?`);
const monthOf = (word: string) => MONTHS.findIndex((m) => new RegExp(`^${m}$`).test(word)) + 1;

interface Read { year: number; month: number; day: number; /** Where it stands in the text. */ from: number; to: number }

function readDate(t: string): Read | undefined {
  const year = /(?<!\d)\d{4}(?!\d)/.exec(t);
  if (!year) return undefined;
  const at = year.index, end = at + 4, before = t.slice(0, at), after = t.slice(end);
  const read = (month = 0, day = 0, from = at, to = end): Read =>
    month >= 1 && month <= 12 ? { year: Number(year[0]), month, day: day <= 31 ? day : 0, from, to } : { year: Number(year[0]), month: 0, day: 0, from: at, to: end };
  const iso = /^[-/.](\d{1,2})(?:[-/.](\d{1,2}))?(?!\d)/.exec(after);
  if (iso) return read(Number(iso[1]), Number(iso[2] ?? 0), at, end + iso[0].length);
  // "12/6/1899" is June or December, and nobody guesses which. "14.4.1899" can only be April.
  const numbers = /(?<![\d./-])(?:(\d{1,2})([-/.]))?(\d{1,2})[-/.]$/.exec(before);
  if (numbers) {
    const [a, b] = [Number(numbers[1] ?? 0), Number(numbers[3])];
    return !a || a > 12 || a === b ? read(b, a, numbers.index) : b > 12 ? read(a, b, numbers.index) : read();
  }
  // Next to the year, or it can be the month of another one ("1886 to May 1887").
  const dayMonth = DAY_MONTH.exec(before);
  if (dayMonth) return read(monthOf(dayMonth[2]!), Number(dayMonth[1] ?? 0), dayMonth.index);
  const first = MONTH_DAY.exec(before);
  if (first) return read(monthOf(first[1]!), Number(first[2] ?? 0), first.index);
  const last = AFTER_YEAR.exec(after);
  return last ? read(monthOf(last[1]!), Number(last[2] ?? 0), at, end + last[0].length) : read();
}

/** A number that grows with time: the first year, then the month and the day when they are clear. Undefined: no year. */
export function dateKey(text: string): number | undefined {
  const t = plainDigits(text.toLowerCase());
  const bc = /(\d{1,4})\s*b\.?\s*c\b/.exec(t);
  if (bc) return -Number(bc[1]) * 10000;
  const date = readDate(t);
  if (date) return date.year * 10000 + date.month * 100 + date.day;
  // "192-?" and "18--", as library catalogues write a decade and a century, and "192X" and "19XX" of EDTF
  // (https://www.loc.gov/standards/datetime/, "Unspecified digit(s) from the right").
  const open = /(?<![\da-z])([12]\d)(?:(\d)[-–x]|--|––|xx)(?![\da-z])/.exec(t);
  if (open) return Number(`${open[1]}${open[2] ?? 0}0`) * 10000;
  // Three digits are a year only when nothing else is there: they can be a page, a size or a number.
  const early = /^\W*(?:(?:c|ca|circa)\b\W*)?(\d{3})\W*$/.exec(t);
  if (early) return Number(early[1]) * 10000;
  const century = /\b(\d{1,2})(?:st|nd|rd|th)\s+(?:century|c\.)/.exec(t);
  return century ? (Number(century[1]) - 1) * 1_000_000 : undefined;
}

/** The text with its date as 1961-04-14 or 1961-04, for a search: people write one day in many ways. A year alone, and a
 *  date that is not clear, stay as they are. */
export function isoDates(text: string): string {
  const t = plainDigits(text.toLowerCase()), date = t.length === text.length ? readDate(t) : undefined;
  if (!date?.month) return text;
  const two = (n: number) => String(n).padStart(2, "0");
  return `${text.slice(0, date.from)}${date.year}-${two(date.month)}${date.day ? `-${two(date.day)}` : ""}${text.slice(date.to)}`;
}

/** The item's date as it was written, "" without one. A collection of another museum brings it as a field that is only called Date. */
export function dateOf({ metadata = [] }: Dated): string {
  const entry = metadata.find((m) => m.property === "dcterms:date")
    ?? metadata.find((m) => m.property === undefined && m.label?.trim().toLowerCase() === "date")
    ?? metadata.find((m) => m.property === "dcterms:created");
  return valueWords(entry?.value ?? "").trim();
}

/** How many have no date that gives them a place among the others. */
export const undated = (items: readonly Dated[]): number => items.filter((o) => dateKey(dateOf(o)) === undefined).length;

/** Oldest first. What has no date that can be read comes last, and what is equal keeps the order it came in. */
export function byDate<T extends Dated>(items: readonly T[]): T[] {
  return items.map((o) => ({ o, key: dateKey(dateOf(o)) ?? Infinity }))
    .sort((a, b) => (a.key === b.key ? 0 : a.key - b.key)).map(({ o }) => o);
}
