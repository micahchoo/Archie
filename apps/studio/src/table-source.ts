// A table, however a person has it: pasted from Excel, Word or a web page, or a CSV or Excel file. OpenRefine takes
// the same two ways in (its manual, "Clipboard" and "Supported file formats"). A kind of file that Archie cannot
// read has a table all the same, so the person can always copy it and paste it.
import { parseCsv } from "./csv-import.js";

export interface Table {
  /** The first row names the columns. */
  rows: string[][];
  /** Lines above that row. */
  above: number;
  /** What the person should know of how it was read. */
  notes: string[];
}
/** Its message is for the person: what this is, and what to do. */
export class NoTableError extends Error {}

const PASTE = "copy the table and paste it here";
/** Bytes, not characters. A list of 100,000 items is about 20 MB. */
const MAX_TABLE_BYTES = 50 * 1024 * 1024;

/** A table without its title and the empty lines above the header, which is the first row that names two columns. */
export function asTable(all: string[][], notes: string[] = []): Table {
  const rows = all.map((r) => r.map((c) => c.trim()));
  const above = rows.findIndex((r) => r.filter((c) => c !== "").length > 1);
  if (above < 0) throw new NoTableError(rows.some((r) => r.some((c) => c !== ""))
    ? `Archie found only one column. In Excel, Word or your browser, select the whole table, with the row that names the columns. Then ${PASTE}.`
    : "There is no table in it.");
  // Excel copies what it shows, and a column that is too narrow for its dates shows only this.
  if (rows.some((r) => r.some((c) => /^#{3,}$/.test(c)))) throw new NoTableError("Some cells show only ####. Make those columns wider in Excel, then copy the table again.");
  return { rows: rows.slice(above), above, notes };
}

/** The words of a file: UTF-8, what Excel calls Unicode text (UTF-16), or the older Windows letters. */
export function decodeText(bytes: Uint8Array): string {
  const utf16 = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : null;
  if (utf16) return new TextDecoder(utf16).decode(bytes);
  try { return new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return new TextDecoder("windows-1252").decode(bytes); }
}
export const readText = async (file: Blob): Promise<string> => decodeText(new Uint8Array(await file.arrayBuffer()));

/** Excel can write the separator on a line of its own above the table. */
const fromText = (text: string): Table => {
  const told = /^sep=(.)\r?\n/i.exec(text);
  return asTable(told ? parseCsv(text.slice(told[0].length), told[1]!) : parseCsv(text));
};

const BREAK = "\uE000"; // a line end that was meant, while the others are only how the page is written
function wordsOf(cell: Element): string {
  const copy = cell.cloneNode(true) as Element;
  for (const el of copy.querySelectorAll("style, script")) el.remove();
  for (const el of copy.querySelectorAll("br, p, div, li")) el.after(BREAK);
  return (copy.textContent ?? "").replace(/\s+/g, " ").split(BREAK).map((l) => l.trim()).filter((l) => l !== "").join("\n");
}
function fromHtml(html: string): Table | null {
  const tables = [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("table")];
  let best: string[][] = [];
  for (const table of tables) {
    const rows: string[][] = [], held: { rows: number; text: string }[] = []; // held: a cell that goes on in the rows below
    for (const tr of table.rows) {
      const row: string[] = [];
      const fill = () => { for (let h = held[row.length]; h && h.rows > 0; h = held[row.length]) { h.rows--; row.push(h.text); } };
      for (const cell of tr.cells) {
        fill();
        const text = wordsOf(cell);
        for (let n = 0; n < Math.min(cell.colSpan, 100); n++) {
          const shown = n === 0 ? text : ""; // a title over all columns names only the first
          held[row.length] = { rows: cell.rowSpan - 1, text: shown };
          row.push(shown);
        }
      }
      fill();
      rows.push(row);
    }
    if (rows.filter((r) => r.length > 1).length > best.filter((r) => r.length > 1).length) best = rows;
  }
  return best.length > 0 ? asTable(best) : null;
}

/** What was pasted. The HTML is first: in it a line end inside a cell is not the end of a row. */
export function tableFromPaste(html: string, text: string): Table {
  return (html ? fromHtml(html) : null) ?? fromText(text);
}

/** Programs whose files only they can read well, and where the table is one copy away. */
const OPEN_IN: [RegExp, string, string][] = [
  [/\.(docx?|rtf)$/i, "a Word file", "Word"],
  [/\.odt$/i, "a LibreOffice document", "LibreOffice"],
  [/\.(xls|xlsb)$/i, "an older Excel file", "Excel"],
  [/\.ods$/i, "a LibreOffice sheet", "LibreOffice"],
  [/\.numbers$/i, "a Numbers file", "Numbers"],
  [/\.pages$/i, "a Pages file", "Pages"],
  [/\.pdf$/i, "a PDF", "your PDF reader"],
];
function cannotRead(name: string): NoTableError {
  const [, kind, app] = OPEN_IN.find(([ending]) => ending.test(name)) ?? [];
  return new NoTableError(kind
    ? `“${name}” is ${kind}, which Archie can't read. Open it in ${app}, ${PASTE}.`
    : `“${name}” is not a table that Archie can read. Open it in its own program, ${PASTE}.`);
}

export async function tableFromFile(file: File): Promise<Table> {
  if (file.size > MAX_TABLE_BYTES) throw new NoTableError(`“${file.name}” is too large to read here. Open it, ${PASTE}.`);
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = new Uint8Array(await file.arrayBuffer()); } catch { throw new NoTableError(`Couldn't read “${file.name}”. It may have been moved or renamed since you chose it. Choose it again.`); }
  const start = String.fromCharCode(...bytes.subarray(0, 5)); // the content, because a name can be wrong
  if (start.startsWith("\xd0\xcf\x11\xe0") && /\.xls[xm]$/i.test(file.name)) throw new NoTableError(`“${file.name}” has a password. Open it in Excel, ${PASTE}.`);
  if (start.startsWith("PK")) {
    const { tableFromXlsx } = await import("./xlsx-table.js");
    const table = await tableFromXlsx(bytes);
    if (table) return table;
    throw /\.xls[xm]$/i.test(file.name) ? new NoTableError(`“${file.name}” may be damaged. Open it in Excel, ${PASTE}.`) : cannotRead(file.name);
  }
  if (/^(\xd0\xcf\x11\xe0|%PDF|\{\\rtf)/.test(start)) throw cannotRead(file.name);
  const text = decodeText(bytes);
  if (text.includes("\0")) throw cannotRead(file.name);
  return (/<table[\s>]/i.test(text) ? fromHtml(text) : null) ?? fromText(text);
}
