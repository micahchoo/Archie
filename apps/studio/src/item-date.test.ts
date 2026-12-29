import { describe, expect, it } from "vitest";
import { byDate, dateKey, dateOf, isoDates } from "./item-date.js";

const item = (id: string, date?: string, property = "dcterms:date") => ({ id, ...(date === undefined ? {} : { metadata: [{ property, value: date }] }) });

describe("dateKey", () => {
  it.each([
    ["1887", 1887_00_00],
    ["c. 1890", 1890_00_00],
    ["[1890?]", 1890_00_00],
    ["1880s", 1880_00_00],
    ["1404–1438", 1404_00_00],
    ["1887-05-03", 1887_05_03],
    ["1887-05", 1887_05_00],
    ["3 May 1887", 1887_05_03],
    ["3rd of May, 1887", 1887_05_03],
    ["May 3, 1887", 1887_05_03],
    ["1887 May 3", 1887_05_03],
    ["Sept. 1887", 1887_09_00],
    ["15th century", 1400_00_00],
    ["450 BC", -450_00_00],
    ["14.4.1961", 1961_04_14], // there is no month 14
    ["14/04/1961", 1961_04_14],
    ["4/14/1961", 1961_04_14],
    ["4.4.1961", 1961_04_04],
    ["04/1961", 1961_04_00],
  ])("reads %s", (text, key) => expect(dateKey(text)).toBe(key));

  it.each([
    ["12/6/1899", 1899_00_00], // the twelfth of June, or the sixth of December
    ["3/4/1961", 1961_00_00],
    ["45/14/1961", 1961_00_00],
    ["1887-90", 1887_00_00], // a range, not a month
    ["1886 to May 1887", 1886_00_00], // the month is of the other year
    ["marked 1887", 1887_00_00],
  ])("takes the year alone when the rest of %s is not clear", (text, key) => expect(dateKey(text)).toBe(key));

  it.each(["undated", "", "spring", "no. 12"])("finds none in “%s”", (text) => expect(dateKey(text)).toBeUndefined());
});

describe("isoDates", () => {
  it.each([
    ["April 1961", "1961-04"],
    ["14.4.1961", "1961-04-14"],
    ["1961-04", "1961-04"],
    ["choir 14 Apr 1961 Galway", "choir 1961-04-14 Galway"],
    ["April 14, 1961", "1961-04-14"],
  ])("writes the date of “%s” in one way", (text, iso) => expect(isoDates(text)).toBe(iso));
  it.each(["3/4/1961", "1961", "April", "choir", "plate 14"])("leaves “%s” as it is", (text) => expect(isoDates(text)).toBe(text));
});

describe("dateOf", () => {
  it("is the item's Date as it was written", () => expect(dateOf(item("a", "c. 1890"))).toBe("c. 1890"));
  it("takes a field that is only called Date, as a collection of another museum brings it", () =>
    expect(dateOf({ metadata: [{ label: "Date", value: "1887" }] })).toBe("1887"));
  it("falls back on Date Created", () => expect(dateOf(item("a", "1887", "dcterms:created"))).toBe("1887"));
  it("is empty without one", () => expect(dateOf(item("a"))).toBe(""));
});

describe("byDate", () => {
  it("puts the oldest first, and what has no date last, both in reading order", () => {
    const all = [item("a", "undated"), item("b", "3 May 1887"), item("c", "1880s"), item("d"), item("e", "1887"), item("f", "1887-05-03"), item("g", "450 BC")];
    expect(byDate(all).map((o) => o.id)).toEqual(["g", "c", "e", "b", "f", "a", "d"]);
    expect(all[0]!.id).toBe("a"); // the reading order itself stays
  });
});
