// @vitest-environment happy-dom
//
// The small components a reader browses with, mounted and clicked. Nothing here needs layout.
import { afterEach, describe, expect, it, vi } from "vitest";
import { asObjectId, BASE_MARKER, metadataRows, type ExhibitsJson, type W3CAnnotation } from "@render/core";
import Credit from "./Credit.svelte";
import Gallery from "./Gallery.svelte";
import ItemFacts from "./ItemFacts.svelte";
import MediaThumbnail from "./MediaThumbnail.svelte";
import MetadataList from "./MetadataList.svelte";
import NoteControls from "./NoteControls.svelte";
import { noteGroups, opensTogether } from "../note-list.js";
import { createNoteSurface } from "../note-surface.svelte.js";
import { sessionFor } from "./session-for.js";
import SearchOverlay from "./SearchOverlay.svelte";
import { flushSync } from "svelte";
import { all, click, failToLoad, hide, one, show, type } from "./mounted.js";

const live = vi.hoisted(() => new Set<string>());
const keeps = vi.hoisted(() => ({ in: "browser" }));
const answers = vi.hoisted(() => ({ words: [] as unknown[], asked: 0 }));
vi.mock("../published.js", async (actual) => {
  const real = await actual<typeof import("../published.js")>();
  return { ...real, createOpenLibrary: () => ({ ...real.createOpenLibrary(), isLiveSlug: (slug: string) => live.has(slug), keptIn: keeps.in, loadWords: async () => { answers.asked++; return answers.words.shift() ?? { state: "whole", items: [] }; } }) };
});
vi.mock("svelte", () => vi.importActual("../../node_modules/svelte/src/index-client.js"));

afterEach(hide);

describe("a picture that does not load", () => {
  it("leaves the exhibit's title on its gallery card", () => {
    const gallery: ExhibitsJson = {
      library: { id: "L", title: "A library" },
      exhibits: [{ id: "e1", slug: "alpha", title: "Alpha Exhibit", order: 0, cover: "https://example.org/gone.jpg" }],
    } as unknown as ExhibitsJson;
    show(Gallery, { gallery });
    expect(document.querySelector(".cover-fallback")).toBeNull();
    failToLoad("img.cover");
    expect(one("a.card .cover-fallback").textContent).toBe("Alpha Exhibit");
    expect(document.querySelector("img.cover")).toBeNull();
  });

  it("says so on an object's plate", () => {
    show(MediaThumbnail, { object: { id: asObjectId("o1"), label: "A plate", source: "https://example.org/plate.png" } });
    failToLoad("img.picture");
    expect(one(".thumb .broken").textContent).toBe("Couldn’t load this image");
  });

  it("leaves the sign for film on a video's plate, and never asks for the recording", () => {
    show(MediaThumbnail, { object: { mediaType: "video", source: "https://example.org/clip.mp4", thumbnail: "https://example.org/clip.jpg" } });
    expect(document.querySelector(".film")).toBeNull();
    failToLoad("img.picture");
    expect(one(".thumb").querySelector(".film")).not.toBeNull();
    expect(document.querySelector("img, video")).toBeNull();
  });
});

describe("All items", () => {
  it("shows a picture, or the sign of its type, for every item", () => {
    const item = (objectId: string, more: object) => ({ objectId, exhibitSlug: "alpha", title: objectId, ...more });
    show(Gallery, {
      gallery: { library: { id: "L", title: "A library" }, exhibits: [{ id: "e1", slug: "alpha", title: "Alpha Exhibit", order: 0 }] } as unknown as ExhibitsJson,
      imageIndex: { images: [
        item("Photo", { thumbnail: "https://example.org/photo.jpg" }),
        item("Talk", { mediaType: "sound" }),
        item("Clip", { mediaType: "video" }),
        item("Place", { tileSource: { kind: "xyz", template: "https://tile.example/{z}/{x}/{y}.png", maxZoom: 6 } }),
      ] },
    });
    click(all(".views button")[1]!);
    expect(all("a.tile").map((t) => [t.querySelector("img")?.getAttribute("src") ?? t.querySelector(".badge")?.textContent?.trim(), t.querySelector(".name")?.textContent])).toEqual([
      ["https://example.org/photo.jpg", "Photo"], ["Audio", "Talk"], ["Video", "Clip"], ["Map", "Place"],
    ]);
  });
});

describe("exhibits that are saved only here", () => {
  // Said once for the gallery. Only the smaller group is marked, and nothing is when all are the same.
  it.each([
    [[], undefined, []],
    [["beta"], "1 of 3 exhibits is saved only in this browser.", ["beta This browser"]],
    [["alpha", "beta"], "2 of 3 exhibits are saved only in this browser.", ["gamma On this site"]],
    [["alpha", "beta", "gamma"], "All 3 exhibits are saved only in this browser.", []],
    [["beta"], "1 of 3 exhibits is saved only on this computer.", ["beta This computer"], "computer"],
    [["alpha", "beta"], "2 of 3 exhibits are saved only on this computer.", ["gamma Comes with Archie"], "computer"],
    [["alpha", "beta", "gamma"], "All 3 exhibits are saved only on this computer.", [], "computer"],
  ])("%j, %s", (here, sentence, marked, place = "browser") => {
    keeps.in = place;
    live.clear();
    for (const slug of here) live.add(slug);
    show(Gallery, { gallery: {
      library: { id: "L", title: "A library" },
      exhibits: ["alpha", "beta", "gamma"].map((slug, order) => ({ id: slug, slug, title: slug, order })),
    } as unknown as ExhibitsJson });
    expect(document.querySelector("header .saved")?.textContent).toBe(sentence);
    expect(all("a.card .caption").map((t) => t.textContent!.replace(/\s+/g, " ").trim()).filter((t) => t.includes(" "))).toEqual(marked);
  });
});

describe("a search in the gallery", () => {
  const library = { id: "L", title: "A library" };
  const open = (query: string) => {
    show(Gallery, {
      gallery: { library, exhibits: [{ id: "e1", slug: "alpha", title: "Botanical Maps", order: 0 }] } as unknown as ExhibitsJson,
      imageIndex: { images: [{ objectId: "o1", exhibitSlug: "alpha", title: "scan_1000" }] } as never,
    });
    type("input.search", query);
    return all(".results .group-head").map((h) => h.textContent);
  };

  it("names only the groups that have something", () => {
    expect(open("scan")).toEqual(["Items (1)"]);
    expect(document.querySelector(".empty")).toBeNull();
  });
  it("and the other way round", () => {
    expect(open("botanical")).toEqual(["Exhibits (1)"]);
    expect(document.querySelector(".empty")).toBeNull();
  });
  const whole = { state: "whole", exhibits: [{ slug: "alpha", words: "Inês Falk\n1874", texts: [{ title: "The first night", text: "Nobody rang the bell.", sectionId: "s1" }, { title: "The engineer", text: "He came in May.", noteId: "n1" }] }], items: [{ exhibitSlug: "alpha", objectId: "o1", words: "scan_1000\nA quay", notes: [{ id: "n1", text: "A zeppelin over the bay" }] }] };
  const arrive = async () => { await new Promise((done) => setTimeout(done)); flushSync(); };
  const said = () => [...all(".looking"), ...all(".limits"), ...all(".empty"), ...all("[role=alert] p")].map((p) => p.textContent).filter(Boolean);

  it("shows titles at once, then the notes, and does not say before that nothing was found", async () => {
    Object.assign(answers, { words: [whole], asked: 0 });
    expect(open("zeppelin")).toEqual([]);
    expect(said()).toEqual(["Looking in the notes…"]);
    type("input.search", "scan");
    expect(all(".group-head").map((h) => h.textContent)).toEqual(["Items (1)"]);
    type("input.search", "zeppelin");
    await arrive();
    expect(all(".group-head").map((h) => h.textContent)).toEqual(["Notes (1)"]);
    expect(one("a.found-note").getAttribute("href")).toBe("#/alpha/a/n1");
    expect(one("a.found-note .words").textContent!.replace(/\s+/g, " ").trim()).toBe("A zeppelin over the bay scan_1000 · Botanical Maps");
    expect(said()).toEqual([]);
    type("input.search", "xylophone");
    expect(said()).toEqual(["No “xylophone” in the titles, details, credits, notes, sections and readings of this library."]);
    expect(answers.asked).toBe(1);
  });
  it("does not say that it searched the credits, when the site is from before they were in the file", async () => {
    answers.words = [{ ...whole, state: "no-credits" }];
    open("xylophone");
    await arrive();
    expect(said()).toEqual(["No “xylophone” in the titles, details, notes, sections and readings of this library."]);
  });
  it("tells a screen reader what it found, and that it found nothing, in a status that is there before", async () => {
    answers.words = [whole];
    open("");
    const told = one('.told[role="status"]');
    expect(told.textContent).toBe("");
    type("input.search", "zeppelin");
    expect(told.textContent).toBe("Looking in the notes…");
    await arrive();
    expect(told.textContent).toBe("Notes 1");
    type("input.search", "came");
    expect(told.textContent).toBe("Readings 1");
    type("input.search", "xylophone");
    expect(told.textContent).toBe("No “xylophone” in the titles, details, credits, notes, sections and readings of this library.");
    type("input.search", "");
    expect(told.textContent).toBe("");
    expect(one(".told").isConnected && told.isConnected).toBe(true);
  });
  it("says that the notes did not come, never that nothing was found, and can try again", async () => {
    answers.words = [{ state: "failed", items: [], exhibits: [] }, whole];
    open("zeppelin");
    await arrive();
    expect(said()).toEqual(["The notes, sections and details couldn’t be loaded, so they are not searched."]);
    expect(all(".switch button").slice(2).map((b) => b.textContent)).toEqual(["Notes –", "Sections –", "Readings –"]); // not 0
    click("[role=alert] button");
    expect(said()).toEqual(["Looking in the notes…"]);
    await arrive();
    expect(all(".group-head").map((h) => h.textContent)).toEqual(["Notes (1)"]);
  });
  it("offers a shorter word that finds more, with the number that it then shows", async () => {
    answers.words = [{ ...whole, items: [{ exhibitSlug: "alpha", objectId: "o1", words: "scan_1000", notes: [{ id: "n1", text: "Two boats" }, { id: "n2", text: "A boat" }] }] }];
    open("boats");
    await arrive();
    expect(all(".group-head").map((h) => h.textContent)).toEqual(["Notes (1)"]);
    expect(one(".close-matches").textContent).toBe("Also try: boat (2)");
    click(".close-matches button");
    expect(one<HTMLInputElement>("input.search").value).toBe("boat");
    expect(all(".group-head").map((h) => h.textContent)).toEqual(["Notes (2)"]);
    expect(one(".close-matches").textContent).toBe("");
    expect(document.activeElement).toBe(one(".close-matches")); // not lost with the button
  });
  it("says of an older site that only its titles were searched", async () => {
    const only = "Only titles were searched. The notes of this library can’t be searched from here.";
    answers.words = [{ state: "absent", items: [], exhibits: [] }];
    open("zeppelin");
    await arrive();
    expect(said()).toEqual([only, "No “zeppelin” in the titles of this library."]);
    type("input.search", "botanical"); // a title has it, and a note can too
    expect(said()).toEqual([only]);
  });
  it("says of a site from before the texts could be searched that they were not", async () => {
    const only = "The narratives and readings of this library can’t be searched from here.";
    answers.words = [{ ...whole, state: "items", exhibits: [] }];
    open("bell");
    await arrive();
    expect(said()).toEqual([only, "No “bell” in the titles, details and notes of this library."]);
    expect(all(".switch button").slice(2).map((b) => b.textContent)).toEqual(["Notes 0", "Sections –", "Readings –"]);
    type("input.search", "zeppelin");
    expect(said()).toEqual([only]);
  });
  it("finds a section and a reading by their words and opens them, and an exhibit by its details", async () => {
    answers.words = [whole];
    open("rang the bell");
    await arrive();
    const row = () => { const a = one("a.found-note"); return [a.getAttribute("href"), a.querySelector(".text")!.textContent, a.querySelector(".where")!.textContent!.trim()]; };
    expect(all(".group-head").map((h) => h.textContent)).toEqual(["Sections (1)"]);
    expect(row()).toEqual(["#/alpha/s/s1", "Nobody rang the bell.", "Section “The first night” · Botanical Maps"]);
    type("input.search", "came in may");
    expect(all(".group-head").map((h) => h.textContent)).toEqual(["Readings (1)"]);
    expect(row()).toEqual(["#/alpha/a/n1", "He came in May.", "Reading “The engineer” · Botanical Maps"]);
    type("input.search", "ines");
    expect(all(".group-head").map((h) => h.textContent)).toEqual(["Exhibits (1)"]);
    expect(one("a.card .desc").textContent).toBe("Details: Inês Falk");
  });
});

describe("the choice of a reading", () => {
  const readings = [{ id: "r1", name: "Cipher", colour: "#4c5d8a" }, { id: "r2", name: "Hoax", colour: "#a03030" }];
  const own = (id: string, reading: string) => ({ id, type: "Annotation", motivation: "commenting", target: "c", body: [], "archie:reading": reading }) as unknown as W3CAnnotation;
    const controls = (notes = [own("a", "r1"), own("b", "r2")]) => {
    const session = sessionFor({ o1: notes }, readings);
    const groups = () => noteGroups(session.annotationsOf("o1"), readings, session.chosen);
    const surface = createNoteSurface({ annotations: () => session.annotationsOf("o1"), listed: () => opensTogether(groups()), textOf: (n) => n.id, eyebrow: () => "" });
    show(NoteControls, { session, surface, readings, objectId: "o1", get groups() { return groups(); } });
    return { session, surface };
  };

  it("tells the readings apart by a shape as well as by a colour, as their marks do", () => {
    controls();
    const drawn = all(".opt path").map((p) => ({ colour: p.getAttribute("stroke"), shape: p.getAttribute("d") }));
    expect(drawn.map((d) => d.colour)).toEqual([BASE_MARKER, "#4c5d8a", "#a03030"]);
    expect(new Set(drawn.map((d) => d.shape)).size).toBe(3);
  });

  it("starts with none preferred, and one press compares two of them at their first common place", () => {
    const { session, surface } = controls();
    expect(one('[aria-checked="true"]').textContent).toContain("General notes");
    const press = one<HTMLButtonElement>(".compare");
    press.focus();
    click(press);
    expect(session.chosen).toEqual(["r1", "r2"]);
    expect(surface.selected).toBe("a");
    expect((all("select") as HTMLSelectElement[]).map((s) => s.selectedOptions[0]!.text)).toEqual(["Cipher", "Hoax"]);
    // The same button ends it, so the keyboard keeps its place.
    expect([document.activeElement, press.textContent]).toEqual([press, "Stop comparing"]);
    click(press);
    expect(session.chosen).toEqual(["r1"]);
  });

  it("is moved with the arrow keys, from one Tab stop, and the page does not act on them too", () => {
    const { session } = controls();
    const page: string[] = [];
    const heard = (e: KeyboardEvent) => { if (!e.defaultPrevented) page.push(e.key); };
    window.addEventListener("keydown", heard);
    const radios = () => all('[role="radio"]'), press = (key: string, more = {}) => { document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more })); flushSync(); };
    const stops = () => radios().map((r) => r.tabIndex);
    expect(stops()).toEqual([0, -1, -1]);
    radios()[0]!.focus();
    press("ArrowRight");
    expect([session.activeReading, document.activeElement === radios()[1], stops()]).toEqual(["r1", true, [-1, 0, -1]]);
    press("ArrowDown");
    expect(session.activeReading).toBe("r2");
    press("ArrowDown"); // from the last to the first
    expect([session.activeReading, document.activeElement === radios()[0]]).toEqual([null, true]);
    press("ArrowUp");
    press("ArrowLeft");
    expect(session.activeReading).toBe("r1");
    expect(page).toEqual([]);
    press("ArrowLeft", { altKey: true }); // the browser's own way back
    press("j");
    expect([session.activeReading, page]).toEqual(["r1", ["ArrowLeft", "j"]]);
    window.removeEventListener("keydown", heard);
  });

  it("offers no comparison where only one reading has notes, and says when two share no place", () => {
    controls([own("a", "r1")]);
    expect(document.querySelector(".compare")).toBeNull();
    const elsewhere = { ...own("b", "r2"), target: { source: "c", selector: { type: "FragmentSelector", value: "xywh=1,1,5,5" } } } as W3CAnnotation;
    const { surface } = controls([own("a", "r1"), elsewhere]);
    click(".compare");
    expect(surface.selected).toBeNull();
    expect(document.body.textContent).toContain("no notes on exactly the same place");
  });
});

describe("a long metadata value", () => {
  it("opens and closes again", () => {
    show(MetadataList, { rows: metadataRows({ metadata: [{ property: "dcterms:provenance", value: "A long history. ".repeat(30) }] }) });
    const more = one(".more");
    const state = () => [more.textContent, more.getAttribute("aria-expanded"), one(".v").classList.contains("clamped")];
    expect(state()).toEqual(["Show more", "false", true]);
    click(more);
    expect(state()).toEqual(["Show less", "true", false]);
    click(more);
    expect(state()).toEqual(["Show more", "false", true]);
  });
});

describe("the finder", () => {
  it("adds up the chosen tags, and narrows them by the typed words", () => {
    const note = (id: string, value: string, tag: string): W3CAnnotation => ({
      id,
      type: "Annotation",
      motivation: "commenting",
      target: "https://example.org/canvas/c1",
      body: [{ type: "TextualBody", purpose: "commenting", value }, { type: "TextualBody", purpose: "tagging", value: tag }],
    });
    show(SearchOverlay, {
      data: { annotationsByObject: { o1: [note("n1", "orchid", "red"), note("n2", "orchid", "blue"), note("n3", "fern", "red")] }, readingAnnotationsByObject: {} },
      hrefOf: (id: string) => `#/e/a/${id}`, onselect: () => {},
      onclose: () => {},
    });
    const facet = (tag: string) => all(".facet").find((f) => f.textContent === `#${tag}`)!;
    const hits = () => all(".result").length;

    click(facet("red"));
    click(facet("blue"));
    expect([facet("red"), facet("blue")].map((f) => f.getAttribute("aria-pressed"))).toEqual(["true", "true"]);
    expect(hits()).toBe(3);
    type(".finder-input", "orchid");
    expect(hits()).toBe(2);
    click(facet("blue"));
    expect(hits()).toBe(1);
    type(".finder-input", "");
    expect(hits()).toBe(2);
  });
});

describe("what the finder says of its results", () => {
  const note = (id: string, value: string, reading?: string) => ({
    id, type: "Annotation", motivation: "commenting", target: "c", body: [{ type: "TextualBody", purpose: "commenting", value }], ...(reading ? { "archie:reading": reading } : {}),
  }) as unknown as W3CAnnotation;
  const readings = [{ id: "r1", name: "Cipher", colour: "#4c5d8a" }];
  const open = (more: object) => show(SearchOverlay, {
    data: { annotationsByObject: { o1: [note("n1", "a star")] }, readingAnnotationsByObject: { o1: { r1: [note("n2", "a star chart", "r1")] } } },
    hrefOf: (id: string) => `#/e/a/${id}`, onselect: () => {}, onclose: () => {}, ...more,
  });

  it("how many notes it found, and the reading of each", () => {
    open({ readings });
    expect(one(".finder-count").textContent).toBe("2 notes");
    type(".finder-input", "chart");
    expect(one(".finder-count").textContent).toBe("1 note");
    expect(all(".locus-reading").map((r) => r.textContent!.trim())).toEqual(["Cipher"]);
    type(".finder-input", "star");
    expect(all(".locus-reading").map((r) => r.textContent!.trim())).toEqual(["General notes", "Cipher"]);
    type(".finder-input", "zeppelin");
    expect(all('[role="status"]').map((s) => s.textContent).filter(Boolean)).toEqual(["No notes match “zeppelin”."]);
  });

  it("no reading where the exhibit has none", () => {
    open({});
    expect(all(".locus-reading")).toEqual([]);
  });
});

describe("a licence that the credit names too", () => {
  const cc = "http://creativecommons.org/licenses/by/3.0/";
  const shown = (value: string, rights = cc) => {
    show(Credit, { rights: { rights, requiredStatement: { label: "", value } } });
    return [one(".credit").textContent!.replace(/\s+/g, " ").trim(), all(".credit a").map((a) => `${a.textContent} ${a.getAttribute("href")}`)];
  };
  it("is said once, and is the link to its terms", () => {
    expect(shown("Big Buck Bunny, Blender Foundation, CC BY 3.0.")).toEqual(["Big Buck Bunny, Blender Foundation, CC BY 3.0.", [`CC BY 3.0 ${cc}`]]);
  });
  it("is said beside a credit that names another one", () => {
    expect(shown("Photo, CC BY 3.0 NL")[0]).toBe("Photo, CC BY 3.0 NL · CC BY 3.0");
    void hide();
    expect(shown("Photo, CC BY-SA 3.0")[0]).toBe("Photo, CC BY-SA 3.0 · CC BY 3.0");
  });
});

describe("web addresses in what a curator wrote", () => {
  it("a credit names its licence once, as a link, and links an address without the full stop", () => {
    show(Credit, { rights: {
      rights: "https://opendatacommons.org/licenses/odbl/",
      requiredStatement: { label: "Basemap", value: "© OpenStreetMap, see https://osm.org/copyright." },
    } });
    expect(all(".credit a").map((a) => [a.textContent, a.getAttribute("href")])).toEqual([
      ["https://osm.org/copyright", "https://osm.org/copyright"],
      ["ODbL", "https://opendatacommons.org/licenses/odbl/"],
    ]);
    expect(one(".credit").textContent).toContain("Basemap: © OpenStreetMap");
    expect(document.querySelector(".credit button")).toBeNull();
  });

  it("an address keeps its own brackets, and not those around it", () => {
    show(Credit, { rights: { requiredStatement: { label: "", value: "Wikipedia (https://en.wikipedia.org/wiki/Mercury_(planet)), and (https://example.org/a)." } } });
    expect(all(".credit a").map((a) => a.getAttribute("href"))).toEqual([
      "https://en.wikipedia.org/wiki/Mercury_(planet)", "https://example.org/a",
    ]);
  });

  it("a value with HTML from a museum is its words and links: a fact, a credit and a description", () => {
    const value = (words: string) => `<span>See <a href="https://digital.example/${words}">${words}</a></span>`;
    const rights = { rights: "http://creativecommons.org/licenses/by/4.0/", requiredStatement: { label: "", value: value("credit") }, metadata: [{ label: "Homepage", value: value("record") }] };
    show(ItemFacts, { what: "image", summary: value("summary"), rights });
    expect(one(".summary").textContent).toBe("See summary");
    expect(all(".item-facts a").map((a) => `${a.textContent} ${a.getAttribute("href")}`)).toEqual([
      "summary https://digital.example/summary", "credit https://digital.example/credit",
      "CC BY 4.0 http://creativecommons.org/licenses/by/4.0/",
    ]);
    void hide();
    show(MetadataList, { rows: metadataRows(rights) });
    expect(one("dd").textContent!.trim()).toBe("See record");
    expect(one("dd a").getAttribute("href")).toBe("https://digital.example/record");
  });

  it("a licence that is not a web address is text, never a link", () => {
    show(Credit, { rights: { rights: "javascript:alert(1)" } });
    expect(document.querySelector("a")).toBeNull();
  });

  it("a detail that is an address is a link", () => {
    show(MetadataList, { rows: metadataRows({ metadata: [{ property: "dcterms:source", value: "https://example.org/a/very/long/record" }] } as never) });
    expect(one<HTMLAnchorElement>("dd a").href).toBe("https://example.org/a/very/long/record");
  });
});
