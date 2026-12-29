import { describe, expect, it, vi } from "vitest";
import { parseCsv } from "./csv-import.js";
import { planLibraryImport, buildLibraryTemplate, type ImportExhibit } from "./library-import.js";
import { suggestMapping, suggestMatchColumn, type ImportObject, type MatchKey } from "./metadata-import.js";

let made = 0;
const photo = (n: number, folder = "", over: Partial<ImportObject> = {}): ImportObject => {
  const id = `id${++made}`, name = `IMG_000${n}`;
  return { id, source: `/assets/${id}-${name}.jpg`, label: name, ...(folder ? { metadata: [{ property: "dcterms:isPartOf", label: "Folder", value: folder }] } : {}), ...over };
};
const exhibit = (title: string, objects: ImportObject[], slug = title.toLowerCase().replaceAll(" ", "-")): ImportExhibit => ({ title, slug, objects });
const plan = (csv: string, exhibits: ImportExhibit[], key: MatchKey = "filename", column?: number) => {
  const rows = parseCsv(csv), header = rows[0]!;
  return planLibraryImport(rows, { targets: suggestMapping(header), matchColumn: column ?? suggestMatchColumn(header, key), matchKey: key }, { exhibits });
};
/** What each item gets: "exhibit > file" and the title. */
const got = (p: ReturnType<typeof plan>, exhibits: ImportExhibit[]) => Object.fromEntries(p.updates.map((u) => {
  const o = exhibits.find((e) => e.slug === u.slug)!.objects.find((o) => o.id === u.objectId)!;
  return [`${u.slug} > ${o.label}`, u.patch.label];
}));
const three = () => [exhibit("1922 First Communion", [photo(1), photo(2)]), exhibit("1961 Choir", [photo(1), photo(2)]), exhibit("Fair", [photo(1)])];
const LIST = (head: string, of = (f: string, _n: number) => f) => `${head},File name,Title\n${of("1922 First Communion", 1)},IMG_0001.jpg,A\n${of("1961 Choir", 1)},IMG_0001.jpg,B\n${of("1961 Choir", 2)},IMG_0002.jpg,C\n${of("Fair", 1)},IMG_0001.jpg,D\n`;
const RIGHT = { "1922-first-communion > IMG_0001": "A", "1961-choir > IMG_0001": "B", "1961-choir > IMG_0002": "C", "fair > IMG_0001": "D" };

describe("one list for all exhibits, which all have an IMG_0001", () => {
  it.each([
    ["the title of the exhibit", LIST("Folder")],
    ["its address", LIST("Exhibit", (f) => f.toLowerCase().replaceAll(" ", "-"))],
    ["a path", LIST("Path", (f) => `D:\\Scans\\${f}`)],
    ["a path with the file", LIST("Path", (f, n) => `Scans/${f}/IMG_000${n}.jpg`)],
    ["a column with any name", LIST("Occasion")],
  ])("gives each item its own row: %s", (_, csv) => {
    const all = three(), p = plan(csv, all);
    expect(got(p, all)).toEqual(RIGHT);
    expect(p).toMatchObject({ changed: 3, lacking: [], strange: [], skipped: [] });
    expect(p.elsewhere).toBeUndefined();
  });

  it("the folder can stand before the file name, also where the column is called Path and nothing else names the file", () => {
    for (const [head, key] of [["File name", "filename"], ["Path", "path"]] as const) {
      const all = three(), p = plan(`${head},Title\n1961 Choir/IMG_0001.jpg,B\nFair\\IMG_0001.jpg,D\nIMG_0002.jpg,x\n`, all, key);
      expect(got(p, all)).toEqual({ "1961-choir > IMG_0001": "B", "fair > IMG_0001": "D" });
      expect(p.skipped).toEqual([{ row: 4, why: "place", reason: "“IMG_0002.jpg” has no folder before it" }]);
    }
  });

  it("without a column that names the exhibit nothing changes, and the rows are named as unclear", () => {
    const p = plan("File name,Title\nIMG_0001.jpg,A\nIMG_0002.jpg,B\n", three());
    expect(p.updates).toEqual([]);
    expect(p.skipped).toEqual([
      { row: 2, why: "unclear", reason: "“IMG_0001.jpg” can be 3 items, in “1922 First Communion”, “1961 Choir” and “Fair”" },
      { row: 3, why: "unclear", reason: "“IMG_0002.jpg” can be 2 items, in “1922 First Communion” and “1961 Choir”" },
    ]);
  });

  it("a name that only one item in the library has needs no folder", () => {
    const all = [exhibit("One", [photo(1)]), exhibit("Two", [photo(2)])];
    expect(got(plan("File name,Title\nIMG_0002.jpg,B\n", all), all)).toEqual({ "two > IMG_0002": "B" });
  });

  it("an id needs no folder, and an id that two exhibits have is unclear", () => {
    const all = three(), id = all[1]!.objects[0]!.id;
    const p = plan(`Folder,archie_id,Title\nFair,${id},B\n`, all, "archieId");
    expect(got(p, all)).toEqual({ "1961-choir > IMG_0001": "B" });
    const old = [exhibit("One", [photo(1, "", { id: "o1" })]), exhibit("Two", [photo(2, "", { id: "o1" })])];
    expect(plan("archie_id,Title\no1,x\n", old, "archieId")).toMatchObject({ updates: [], skipped: [{ why: "unclear" }] });
  });

  it("a whole path or address needs no folder", () => {
    const all = [exhibit("One", [photo(1, "", { source: "https://a.org/1/x.jpg" })]), exhibit("Two", [photo(1, "", { source: "https://a.org/2/x.jpg" })])];
    expect(got(plan("Path,Title\nhttps://a.org/2/x.jpg,B\n", all, "path"), all)).toEqual({ "two > IMG_0001": "B" });
  });

  it("names the folders that no exhibit has, the rows with no such picture, and the exhibits without a row", () => {
    const all = three(), p = plan("Folder,File name,Title\n1961 Choir,IMG_0001.jpg,B\n1961 Choir,IMG_0009.jpg,x\n1999 Fete,IMG_0001.jpg,x\n1999 Fete,IMG_0002.jpg,y\n,IMG_0001.jpg,z\n", all);
    expect(got(p, all)).toEqual({ "1961-choir > IMG_0001": "B" });
    expect(p).toMatchObject({ changed: 1, strange: ["1999 Fete"], lacking: ["1922 First Communion", "Fair"], chosen: { others: 2, column: "Folder" } });
    expect(p.skipped).toEqual([{ row: 3, why: "none", reason: "“1961 Choir” has no “IMG_0009.jpg”" }, { row: 4, why: "other", reason: "no exhibit or folder here is called “1999 Fete”" }, { row: 5, why: "other", reason: "no exhibit or folder here is called “1999 Fete”" }, { row: 6, why: "place", reason: "“Folder” is empty" }]);
  });

  it("a list about folders that are not here waits for the person", () => {
    const all = [exhibit("Aunt Bridie", [photo(1)])];
    const p = plan("Folder,File name,Title\n1922,IMG_0001.jpg,A\n", all);
    expect(p.elsewhere).toEqual({ names: ["1922"] });
  });

  it("two exhibits with one title are not told apart, but by their addresses they are", () => {
    const all = [exhibit("Choir", [photo(1)], "choir-1"), exhibit("Choir", [photo(1)], "choir-2")];
    expect(plan("Folder,File name,Title\nChoir,IMG_0001.jpg,x\n", all)).toMatchObject({ updates: [], skipped: [{ why: "unclear" }] });
    expect(got(plan("Folder,File name,Title\nchoir-2,IMG_0001.jpg,B\n", all), all)).toEqual({ "choir-2 > IMG_0001": "B" });
  });

  it("the ending tells two files of one folder apart, whatever their titles are", () => {
    const film = (label: string) => photo(1, "", { id: "film", source: "/assets/film-IMG_0001.mp4", label });
    for (const label of ["IMG_0001", "The film"]) {
      const all = [exhibit("1961 Choir", [photo(1, "", { label: label === "IMG_0001" ? "Mine" : "IMG_0001" }), film(label)])];
      const p = plan("Folder,File name,Title\n1961 Choir,IMG_0001.jpg,A\n1961 Choir,IMG_0001.mp4,B\n", all);
      expect(p.updates.map((u) => [u.objectId === "film", u.patch.label])).toEqual([[false, "A"], [true, "B"]]);
    }
  });

  it("two files with one name in storage are both named", () => {
    const one = (id: string, label: string) => photo(1, "", { id, source: `/assets/${id}-scan_1.jpg`, label });
    expect(plan("Folder,File name,Title\nFair,scan 1.jpg,A\n", [exhibit("Fair", [one("a", "The house"), one("b", "The door")])]).skipped[0]!.reason)
      .toBe("“scan 1.jpg” can be “The house” or “The door”: Archie keeps both files under one name");
  });

  it("a row that only a person can prove names its picture and exhibit, and a surer folder or item goes first", () => {
    const older = (id: string, label: string) => photo(1, "", { id, source: `/assets/${id}-________1.jpg`, label });
    const all = [exhibit("Fair", [older("a", "The wedding")]), exhibit("Choir", [older("a", "Свадьба 1")])];
    const csv = "Folder,File name,Title\nFair,Свадьба 1.jpg,A\nChoir,Свадьба 1.jpg,B\nChoir,Процесс 1.jpg,C\n", p = plan(csv, all);
    expect(p.updates.map((u) => [u.slug, u.patch.label])).toEqual([["choir", "B"]]);
    expect(p.unproven).toMatchObject([{ row: 2, slug: "fair", objectId: "a", label: "The wedding", name: "Свадьба 1.jpg" }]);
    expect(p.skipped.map((s) => s.why)).toEqual(["unproven", "none"]);
    expect(plan("File name,Title\nСвадьба 1.jpg,A\n", all).updates.map((u) => u.slug)).toEqual(["choir"]);
  });

  it("asks the parser of web addresses nothing about names that are none: for 5,000 rows it took 2 s in Chrome", () => {
    const parser = vi.spyOn(globalThis, "URL");
    const objects = Array.from({ length: 300 }, (_, i) => photo(i, ""));
    const p = plan(`Folder,File name,Title\n${objects.map((_, i) => `Fair,IMG_000${i}.jpg,Photo ${i}`).join("\n")}\n`, [exhibit("Fair", objects)]);
    expect(p.updates).toHaveLength(300);
    expect(parser).not.toHaveBeenCalled();
    parser.mockRestore();
  });

  it("rows that say different things about one item are left out", () => {
    const p = plan("Folder,File name,Title\nFair,IMG_0001.jpg,A\nFair,IMG_0001.jpg,B\n", three());
    expect(p).toMatchObject({ updates: [], repeated: { rows: 2, items: 1 } });
  });

  it("the second time it changes nothing", () => {
    const all = three(), first = plan(LIST("Folder"), all);
    const after = all.map((e) => ({ ...e, objects: e.objects.map((o) => { const u = first.updates.find((u) => u.objectId === o.id); return u ? { ...o, label: u.patch.label! } : o; }) }));
    expect(plan(LIST("Folder"), after)).toMatchObject({ updates: [], unchanged: 4, changed: 0, lacking: [] });
  });
});

describe("exhibits made from a folder of folders, beside others", () => {
  const all = () => [exhibit("Parish Archive", [photo(1, "1922"), photo(1, "1961/front"), photo(1, "1961/back"), photo(3)]), exhibit("Fair", [photo(1)])];
  const titles = (csv: string, exhibits = all()) => { const p = plan(csv, exhibits); return p.updates.map((u) => `${u.slug} ${exhibits.flatMap((e) => e.objects).find((o) => o.id === u.objectId)!.metadata?.[0]?.value ?? "-"} ${u.patch.label}`); };

  it("the exhibit is the first folder of an item, and a list need not name it", () => {
    expect(titles("Folder,File name,Title\n1922,IMG_0001.jpg,A\n1961/front,IMG_0001.jpg,B\nParish Archive/1961/back,IMG_0001.jpg,C\nFair,IMG_0001.jpg,D\nParish Archive,IMG_0003.jpg,E\n"))
      .toEqual(["parish-archive 1922 A", "parish-archive 1961/front B", "parish-archive 1961/back C", "fair - D", "parish-archive - E"]);
  });

  it("a folder that is not in the exhibit gives nothing to the pictures that are", () => {
    expect(titles("Folder,File name,Title\nFair,IMG_0001.jpg,D\nParish Archive/1970,IMG_0001.jpg,x\nParish Archive/1970,IMG_0003.jpg,x\n")).toEqual(["fair - D"]);
  });

  it("a folder that is an exhibit, and also a folder in another one, is unclear", () => {
    const both = [...all(), exhibit("1922", [photo(1)])];
    const p = plan("Folder,File name,Title\n1922,IMG_0001.jpg,A\nFair,IMG_0001.jpg,D\n", both);
    expect(got(p, both)).toEqual({ "fair > IMG_0001": "D" });
    expect(p.skipped.map((s) => s.why)).toEqual(["unclear"]);
    expect(titles("Folder,File name,Title\nParish Archive/1922,IMG_0001.jpg,A\n", both)).toEqual(["parish-archive 1922 A"]);
  });

  it("two folders of the list that end as one folder here are both left out", () => {
    const p = plan("Folder,File name,Title\n1950/Fair,IMG_0001.jpg,x\n1970/Fair,IMG_0001.jpg,y\n1922,IMG_0001.jpg,A\n", all());
    expect(p.updates.map((u) => u.patch.label)).toEqual(["A"]);
    expect(p.skipped).toEqual([{ row: 2, why: "unclear", reason: "“1950/Fair” can be more than one folder" }, { row: 3, why: "unclear", reason: "“1970/Fair” can be more than one folder" }]);
  });
});

describe("the starter spreadsheet for all exhibits", () => {
  it("names the exhibit of each item, and comes back without a change", () => {
    const all = three(), csv = buildLibraryTemplate(all), rows = parseCsv(csv), header = rows[0]!;
    expect(header.slice(0, 3)).toEqual(["archie_id", "exhibit", "filename"]);
    expect(rows[3]!.slice(1, 3)).toEqual(["1961 Choir", "IMG_0001.jpg"]);
    expect(plan(csv, all, "archieId", 0)).toMatchObject({ updates: [], unchanged: 5, skipped: [] });
  });
});
