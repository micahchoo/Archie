// The first sheet of an Excel file, as the person saw it. An .xlsx is a zip with XML in it, and the app has a reader
// for both, so this needs no library. Excel keeps a date as a number of days, and how it looks in a format beside it:
// here the number is written with that format again, as SheetJS does (docs.sheetjs.com, "Dates and Times").
import { ZipFilesystem, type FsDirectory } from "@render/core";
import { NoTableError, asTable, type Table } from "./table-source.js";

// A sheet that is mostly empty, formatted cells packs far better than the 100:1 that a library may have.
const LIMITS = { maxTotalBytes: 400 * 1024 * 1024, maxEntries: 20_000, maxRatio: 1100 };
const MAX_COLUMNS = 1000;

/** Null when this zip is no Excel file, or cannot be read. */
export async function tableFromXlsx(bytes: Uint8Array): Promise<Table | null> {
  let rows: string[][];
  const notes: string[] = [];
  let more = ""; // said when the first sheet has no table: it is often a page with a title and some words
  try {
    const root = await ZipFilesystem.fromZip(bytes, LIMITS).root();
    const book = await xml(root, "xl/workbook.xml");
    if (!book) return null;
    const sheets = all(book, "sheet").filter((s) => !/hidden/i.test(s.getAttribute("state") ?? ""));
    const first = sheets[0];
    const id = first && [...first.attributes].find((a) => a.localName === "id" && a.prefix)?.value;
    const target = all(await xml(root, "xl/_rels/workbook.xml.rels"), "Relationship").find((r) => r.getAttribute("Id") === id)?.getAttribute("Target");
    const sheet = target ? await xml(root, target.startsWith("/") ? target.slice(1) : `xl/${target}`) : null;
    if (!first || !sheet) return null;
    const strings = all(await xml(root, "xl/sharedStrings.xml"), "si").map(words);
    const show = formatsOf(await xml(root, "xl/styles.xml"), /^(1|true)$/.test(all(book, "workbookPr")[0]?.getAttribute("date1904") ?? ""));
    rows = rowsOf(sheet, strings, show.cell);
    if (sheets.length > 1) more = `The first sheet, “${first.getAttribute("name")}”, has no list, and this file has ${sheets.length} sheets. Open it in Excel, go to the sheet with your list, copy the table and paste it here.`;
    if (more) notes.push(`This is the first sheet, “${first.getAttribute("name")}”. For another sheet, copy its table and paste it here.`);
    if (show.reordered()) notes.push("Some dates are written as year-month-day, because the file doesn't say if you put the day or the month first.");
  } catch (e) {
    console.warn("[xlsx] could not be read", e);
    return null;
  }
  try { return asTable(rows, notes); } catch (e) { throw more && e instanceof NoTableError ? new NoTableError(more) : e; }
}

async function xml(root: FsDirectory, path: string): Promise<Document | null> {
  const names = path.split("/"), leaf = names.pop()!;
  let dir = root;
  try {
    for (const n of names) dir = await dir.getDirectory(n);
    const doc = new DOMParser().parseFromString(new TextDecoder().decode(await (await dir.getFile(leaf)).readable()), "application/xml");
    return doc.querySelector("parsererror") ? null : doc;
  } catch { return null; }
}
/** By the plain name, because two kinds of .xlsx have different namespaces, and some programs write a prefix. */
const all = (at: Document | Element | null, name: string): Element[] => (at ? [...at.getElementsByTagNameNS("*", name)] : []);
/** The text of a cell in all its pieces. A Japanese reading aid (rPh) is not a part of it. */
const words = (el: Element): string => all(el, "t").filter((t) => (t.parentNode as Element).localName !== "rPh").map((t) => t.textContent ?? "").join("")
  .replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))).replace(/\r\n?/g, "\n");

function rowsOf(sheet: Document, strings: string[], show: (value: number, style: number) => string): string[][] {
  const rows: string[][] = [];
  for (const row of all(sheet, "row")) {
    const at = Number(row.getAttribute("r")) || rows.length + 1;
    while (rows.length < at - 1 && rows.length < 1_048_576) rows.push([]);
    const cells: string[] = [];
    for (const c of all(row, "c")) {
      const column = columnOf(c.getAttribute("r")) ?? cells.length;
      if (column >= MAX_COLUMNS) break;
      while (cells.length < column) cells.push("");
      const kind = c.getAttribute("t") ?? "n", raw = all(c, "v")[0]?.textContent ?? "";
      cells[column] = kind === "inlineStr" ? words(c)
        : kind === "s" ? strings[Number(raw)] ?? ""
        : kind === "b" ? (raw === "1" ? "TRUE" : "FALSE")
        : kind === "e" || raw === "" ? "" // "#REF!" is no title of a photo
        : kind === "d" ? raw.replace(/T00:00(:00(\.0+)?)?Z?$/, "")
        : kind === "n" ? show(Number(raw), Number(c.getAttribute("s") ?? 0))
        : raw;
    }
    rows.push(cells);
  }
  return rows;
}
function columnOf(ref: string | null): number | null {
  const letters = /^[A-Z]+/.exec(ref ?? "")?.[0];
  return letters ? [...letters].reduce((n, l) => n * 26 + l.charCodeAt(0) - 64, 0) - 1 : null;
}

// ---- How a number was shown ---------------------------------------------------------------------------

/** The formats that Excel knows by number only (ECMA-376 part 1, 18.8.30). "local" = by the settings of the computer. */
const BUILT_IN: Record<number, string> = {
  1: "0", 2: "0.00", 14: "local", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "local h:mm",
  45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss",
};
// The languages of a format that names one by its Windows number; the low ten bits are the language.
const LANGUAGES: Record<number, string> = { 5: "cs", 6: "da", 7: "de", 8: "el", 9: "en", 10: "es", 11: "fi", 12: "fr", 14: "hu", 16: "it", 19: "nl", 20: "nb", 21: "pl", 22: "pt", 24: "ro", 25: "ru", 26: "hr", 27: "sk", 29: "sv", 31: "tr", 34: "uk", 36: "sl" };

function formatsOf(styles: Document | null, from1904: boolean) {
  const own = new Map(all(styles, "numFmt").map((f) => [Number(f.getAttribute("numFmtId")), f.getAttribute("formatCode") ?? ""]));
  const codes = all(all(styles, "cellXfs")[0] ?? null, "xf").map((x) => {
    const id = Number(x.getAttribute("numFmtId") ?? 0);
    return own.get(id) ?? BUILT_IN[id] ?? "";
  });
  let reordered = false;
  return {
    reordered: () => reordered,
    cell(value: number, style: number): string {
      const code = codes[style] ?? "";
      const local = /^local|\[\$-F800\]/i.test(code);
      const shown = formatNumber(value, code, from1904);
      if (local && shown !== plain(value)) reordered = true;
      return shown;
    },
  };
}

/** A "/" in a date format stands for the mark that the language of the format puts there: 5.3.1951 in German. */
const between = (language: string): string =>
  new Intl.DateTimeFormat(language, { day: "numeric", month: "numeric", year: "numeric" }).formatToParts(0).find((p) => p.type === "literal")?.value.trim() || "/";
const plain = (value: number): string => String(Number(value.toPrecision(15)));

/** Exported for its test. Only what a list of titles has: dates, times, and numbers with zeros or letters in front. */
export function formatNumber(value: number, code: string, from1904 = false): string {
  const said = /\[\$[^\]-]*-([^\]]*)\]/.exec(code)?.[1];
  const language = !said ? undefined : /^[a-z]{2,3}(-|$)/i.test(said) ? said : LANGUAGES[parseInt(said, 16) & 0x3ff];
  if (said && /^F800$/i.test(said)) code = "local";
  if (said && /^F400$/i.test(said)) code = "h:mm:ss";
  // Text in quotes, one marked letter, a run of one format letter, AM/PM, hours that do not start again, a tag, or a sign.
  const parts = [...code.replace(/^local/, "yyyy-mm-dd").matchAll(/"([^"]*)"|\\(.)|_.|\*.|(AM\/PM|A\/P)|\[(h+)\]|\[[^\]]*\]|(y+|m+|d+|h+|s+(?:\.0+)?)|(0+(?:\.0+)?)|(.)/gi)];
  const end = parts.findIndex((p) => p[7] === ";"), used = end < 0 ? parts : parts.slice(0, end);
  if (!used.some((p) => p[4] || p[5])) {
    const digits = used.filter((p) => p[6]), others = used.filter((p) => p[7] && !/[\s()/-]/.test(p[7]));
    if (digits.length !== 1 || others.length > 0 || value < 0) return plain(value);
    const [whole, rest = ""] = digits[0]![6]!.split(".");
    const text = value.toFixed(rest.length).split(".");
    text[0] = text[0]!.padStart(whole!.length, "0");
    return used.map((p) => p[1] ?? p[2] ?? (p[6] ? text.join(".") : p[7] ?? "")).join("").trim();
  }
  // Day 60 is 29 February 1900, which never was: Excel has it, so the days before it are one too low.
  // LibreOffice has older dates too, as numbers below zero, back to the first day of this calendar.
  const days = from1904 ? value + 1462 : value > 0 && value < 60 ? value + 1 : value;
  const seconds = Math.round(days * 86400), date = new Date(Date.UTC(1899, 11, 30) + seconds * 1000);
  if (value < -115_858 || !(date.getUTCFullYear() <= 9999)) return plain(value);
  const twelve = used.some((p) => p[3]), two = (n: number, run: string) => (run.length > 1 ? String(n).padStart(2, "0") : String(n));
  const name = (options: Intl.DateTimeFormatOptions) => {
    // Beside a day, some languages have another form of a month: "5 marca", not "marzec".
    const day = used.some((p) => /^d{1,2}$/i.test(p[5] ?? "")) && options.month ? { day: "numeric" as const } : {};
    const kind = options.month ? "month" : "weekday";
    return new Intl.DateTimeFormat(language, { ...options, ...day, timeZone: "UTC" }).formatToParts(date).find((p) => p.type === kind)!.value;
  };
  return used.map((p, i) => {
    if (p[1] !== undefined || p[2] !== undefined) return p[1] ?? p[2];
    if (p[3]) return date.getUTCHours() < 12 ? "AM" : "PM";
    if (p[4]) return two(Math.trunc(Math.round(value * 86400) / 3600), p[4]);
    if (p[7] === "/" && language) return between(language);
    const run = p[5]?.toLowerCase();
    if (!run) return p[6] ?? p[7] ?? (p[0].startsWith("_") ? " " : "");
    const near = (step: number) => { for (let j = i + step; used[j]; j += step) { const other = used[j]![5] ?? used[j]![4]; if (other) return other[0]!.toLowerCase(); } return ""; };
    switch (run[0]) {
      case "y": return String(date.getUTCFullYear()); // all four digits: "51" does not say which century
      case "d": return run.length < 3 ? two(date.getUTCDate(), run) : name({ weekday: run.length === 3 ? "short" : "long" });
      case "h": return two(twelve ? (date.getUTCHours() + 11) % 12 + 1 : date.getUTCHours(), run);
      case "s": return two(date.getUTCSeconds(), run.split(".")[0]!);
      default:
        if (near(-1) === "h" || near(1) === "s") return two(date.getUTCMinutes(), run);
        return run.length < 3 ? two(date.getUTCMonth() + 1, run) : name({ month: run.length === 3 ? "short" : "long" });
    }
  }).join("").trim();
}
