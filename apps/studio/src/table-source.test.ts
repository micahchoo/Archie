// @vitest-environment jsdom
// The .xlsx, the .xls and the .csv were made with LibreOffice from one sheet. The browser test uses them too.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ZipFilesystem } from "@render/core";
import { parseCsv } from "./csv-import.js";
import { asTable, decodeText, tableFromFile, tableFromPaste } from "./table-source.js";
import { formatNumber } from "./xlsx-table.js";

/** jsdom's File has no arrayBuffer(). */
const file = (name: string, content: Uint8Array | string) => {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : new Uint8Array(content);
  return { name, size: bytes.length, arrayBuffer: async () => bytes.buffer } as unknown as File;
};
const real = (name: string) => file(name, readFileSync(`e2e/title-list/${name}`));
const rows = [["File", "Title", "Date"], ["1.jpg", "Bell, the", "1851"]];

describe("text", () => {
  it.each([
    ["commas", 'File,Title,Date\n1.jpg,"Bell, the",1851\n'],
    ["semicolons", "File;Title;Date\r\n1.jpg;Bell, the;1851\r\n"],
    ["tabs", "File\tTitle\tDate\n1.jpg\tBell, the\t1851"],
    ["semicolons and a byte order mark", "\uFEFFFile;Title;Date\n1.jpg;Bell, the;1851"],
    ["the separator named by Excel", "sep=;\nFile;Title;Date\n1.jpg;Bell, the;1851"],
    ["the name of the list above it", "My list\nFile;Title;Date\n1.jpg;Bell, the;1851"],
  ])("%s", async (_, text) => {
    expect((await tableFromFile(file("list.csv", text))).rows).toEqual(rows);
  });
  it("keeps a mark of inches in a cell", () => {
    expect(parseCsv('a,b\n5" plate,x\n')).toEqual([["a", "b"], ['5" plate', "x"]]);
  });
  it("reads UTF-8, Windows-1252 and what Excel calls Unicode text", () => {
    expect(decodeText(new TextEncoder().encode("Baptême"))).toBe("Baptême");
    expect(decodeText(new Uint8Array([0xea, 0x20, 0x93, 0x94]))).toBe("ê “”");
    expect(decodeText(new Uint8Array([0xff, 0xfe, 0xea, 0]))).toBe("ê");
  });
  it("says what is wrong with a list that is no table", () => {
    expect(() => asTable(parseCsv("Scan 1\nScan 2"))).toThrow(/only one column/);
    expect(() => asTable([])).toThrow("There is no table in it.");
    expect(() => tableFromPaste("", "File\tDate\n1.jpg\t########")).toThrow(/wider in Excel/);
  });
});

describe("a pasted table", () => {
  it("from Word or a web page: lines in a cell stay in it, and the way the page is written does not count", () => {
    const html = `<h1>List</h1><table><tr><td><p>File</p></td><td><p>Title</p></td></tr>
      <tr><td><p>1.jpg</p></td><td><p>The
        bell</p><p>and&nbsp;the roof</p></td></tr></table>`;
    expect(tableFromPaste(html, "File\nTitle\n1.jpg\nThe bell\nand the roof").rows).toEqual([["File", "Title"], ["1.jpg", "The bell\nand the roof"]]);
  });
  it("a cell over two rows says the same for both, and a title over all columns is no header", () => {
    const html = `<table><tr><td colspan="3">Parish</td></tr><tr><td>File<td>Title<td>Date</tr>
      <tr><td>1.jpg<td>Bell<td rowspan="2">1851</tr><tr><td>2.jpg<td>Roof</tr></table>`;
    expect(tableFromPaste(html, "")).toEqual({ above: 1, notes: [], rows: [["File", "Title", "Date"], ["1.jpg", "Bell", "1851"], ["2.jpg", "Roof", "1851"]] });
  });
  it("words without a table fall back on the plain text", () => {
    expect(tableFromPaste("<p>File</p>", "File\tTitle\tDate\n1.jpg\tBell, the\t1851").rows).toEqual(rows);
  });
});

describe("a file", () => {
  it("Excel: the first sheet, with each date and number as it was shown", async () => {
    expect(await tableFromFile(real("list.xlsx"))).toEqual({
      above: 2,
      notes: ["This is the first sheet, “Letters”. For another sheet, copy its table and paste it here."],
      rows: [
        ["File", "Title", "Date", "Identifier"],
        ["article.png", "Baptême, “page 1”", "05/03/1951", "00123"],
        ["herbal.png", "The bell", "5. März 1951", "7"],
        ["script.png", "The roof", "05/03/1851"], // before 1900 LibreOffice counts below zero
        ["cosmological.png", "The choir", "1887"],
      ],
    });
  });
  it("the CSV that Excel makes in most of Europe", async () => {
    const { rows } = await tableFromFile(real("semicolon-1252.csv"));
    expect(rows.slice(0, 3)).toEqual([["File", "Title", "Date", "Identifier"], ["article.png", "Baptême, “page 1”", "05/03/1951", "00123"], ["herbal.png", "The bell", "5. März 1951", "7"]]);
  });
  it.each([
    ["list.xls", "is an older Excel file, which Archie can't read. Open it in Excel, copy the table and paste it here."],
  ])("%s says what to do", async (name, what) => { await expect(tableFromFile(real(name))).rejects.toThrow(`“${name}” ${what}`); });
  it.each([
    ["a.docx", "PK\x03\x04", "is a Word file"], ["a.ods", "PK\x03\x04", "is a LibreOffice sheet"], ["a.numbers", "PK\x03\x04", "is a Numbers file"],
    ["a.pdf", "%PDF-1.7", "is a PDF"], ["a.xlsx", "PK\x03\x04", "may be damaged"], ["a.jpg", "x\0y", "is not a table that Archie can read"],
  ])("%s says what to do", async (name, start, what) => {
    await expect(tableFromFile(file(name, start))).rejects.toThrow(new RegExp(`“${name}” ${what}.*copy the table and paste it here`));
  });
  it("an Excel file with a password is not called an old one", async () => {
    await expect(tableFromFile(file("a.xlsx", new Uint8Array([0xd0, 0xcf, 0x11, 0xe0])))).rejects.toThrow("“a.xlsx” has a password.");
  });

  /** The smallest file that Excel would open. `cells` is one row below the header. */
  async function xlsx(cells: string, styles = "", book = "", { sheets = "", header = '<x:c t="str"><x:v>File</x:v></x:c><x:c t="str"><x:v>Title</x:v></x:c>' } = {}) {
    const zip = new ZipFilesystem();
    const put = async (path: string, text: string) => {
      const names = path.split("/"), leaf = names.pop()!;
      let dir = await zip.root();
      for (const n of names) dir = await dir.getDirectory(n, { create: true });
      const w = await (await dir.getFile(leaf, { create: true })).writable();
      await w.write(text); await w.close();
    };
    await put("xl/workbook.xml", `<x:workbook xmlns:x="m" xmlns:r="r">${book}<x:sheets><x:sheet name="Old" state="hidden" r:id="a"/><x:sheet name="List" r:id="b"/>${sheets}</x:sheets></x:workbook>`);
    await put("xl/_rels/workbook.xml.rels", `<Relationships><Relationship Id="b" Target="/xl/worksheets/two.xml"/></Relationships>`);
    await put("xl/styles.xml", `<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/>${styles}</cellXfs></styleSheet>`);
    await put("xl/worksheets/two.xml", `<x:worksheet xmlns:x="m"><x:sheetData><x:row>${header}</x:row><x:row>${cells}</x:row></x:sheetData></x:worksheet>`);
    return tableFromFile(file("list.xlsx", zip.toZip()));
  }
  it("says so when the file does not say the order of day and month", async () => {
    const { rows, notes } = await xlsx(`<x:c><x:v>1</x:v></x:c><x:c s="1"><x:v>18692</x:v></x:c>`);
    expect(rows[1]).toEqual(["1", "1951-03-05"]);
    expect(notes).toEqual(["Some dates are written as year-month-day, because the file doesn't say if you put the day or the month first."]);
  });
  it("counts from 1904 when the file does, and leaves an error cell empty", async () => {
    expect((await xlsx(`<x:c t="e"><x:v>#REF!</x:v></x:c><x:c s="1"><x:v>17230</x:v></x:c>`, "", `<x:workbookPr date1904="1"/>`)).rows[1]).toEqual(["", "1951-03-05"]);
  });
  it("says that there are more sheets when the first one has no list", async () => {
    await expect(xlsx("", "", "", { header: '<x:c t="str"><x:v>Parish archive</x:v></x:c>', sheets: '<x:sheet name="Photos" r:id="c"/>' }))
      .rejects.toThrow("The first sheet, “List”, has no list, and this file has 2 sheets. Open it in Excel, go to the sheet with your list, copy the table and paste it here.");
  });
  it("puts a cell in its own column, and joins the pieces of a text", async () => {
    expect((await xlsx(`<x:c r="C2" t="inlineStr"><x:is><x:r><x:t>The </x:t></x:r><x:r><x:t>bell</x:t></x:r><x:rPh><x:t>beru</x:t></x:rPh></x:is></x:c>`)).rows[1]).toEqual(["", "", "The bell"]);
  });
});

it.each([
  [18692, "d/m/yyyy", "5/3/1951"], [18692, "m/d/yy", "3/5/1951"], [18692, "[$-409]mmmm d, yyyy", "March 5, 1951"], [18692, "[$-en-GB]d mmm yy", "5 Mar 1951"],
  [18692, "[$-415]d mmmm yyyy", "5 marca 1951"], [18692, 'yyyy"-"mm\\-dd;@', "1951-03-05"], [18692, "[$-407]dd/mm/yyyy", "05.03.1951"], [18692, "yyyy", "1951"],
  [1, "yyyy-mm-dd", "1900-01-01"], [18692.5625, "dd/mm/yyyy hh:mm", "05/03/1951 13:30"], [0.5625, "h:mm AM/PM", "1:30 PM"], [1.0425, "[h]:mm:ss", "25:01:12"], [0.0021, "mm:ss", "03:01"],
  [1851, "", "1851"], [1851, "General", "1851"], [0.1 + 0.2, "General", "0.3"], [12, "0000", "0012"], [12, '"A-"000', "A-012"], [1.5, "0.00", "1.50"], [1234, "#,##0", "1234"],
])("%d in the format “%s” is %s", (value, code, shown) => { expect(formatNumber(value, code)).toBe(shown); });
