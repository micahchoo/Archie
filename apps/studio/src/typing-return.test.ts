// What a start does with the words that were in a field when the last page crashed. The store is real, over memory.
import { AnnotationSession, appendEditSection, appendNewSection, asClientId, asExhibitId, sectionKey, tagsOf, commentTextOf, writeStructure, type LogicalId } from "@render/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { saveLastBinding } from "./binding.js";
import { bootLibrary } from "./library-boot.js";
import { forgetLinkForTests, storedLink } from "./link-record.js";
import { forgetLibraryForTests } from "./open-library.js";
import { hasParkedNotes, restoreParkedNotes } from "./parked-notes.js";
import { resetSaveQueueForTests, setWriterGate } from "./save-queue.svelte.js";
import { loadLibraryMeta, openExhibitAnnotationsDir, openExhibitStructureDir, saveLibraryMeta, type ExhibitMeta, type LibraryMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";
import { forgetLost, typing, type Draft } from "./typing-draft.svelte.js";
import { examplesOf } from "./stub-examples.js";

vi.mock("./LostWords.svelte", () => ({ default: {} })); // the message itself needs a page: e2e/typed-text-crash.spec.ts

const PROJECT = "archie-demo-project/", FILE = `${PROJECT}typing.json`;
const alice = asClientId("alice");
const settled = async () => { for (let i = 0; i < 40; i++) await new Promise((r) => setTimeout(r, 0)); };
let opfs: ReturnType<typeof stubOpfs>;
beforeEach(() => { opfs = stubOpfs(); stubLocalStorage(); opfs.put(`${PROJECT}id-scheme.json`, `{"idScheme":2}`); }); // or the start brings the ids up to date
afterEach(async () => { await settled(); forgetLost(); await settled(); resetSaveQueueForTests(); forgetLibraryForTests(); forgetLinkForTests(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const EXHIBIT = {
  id: "ex-a", slug: "a", title: "A", objects: [{ id: "o1", source: "/m.png", label: "Item", width: 4, height: 4 }],
  sections: [{ id: "s1", title: "Title", objectId: "o1", prose: "Text" }], readings: [{ id: "colour", name: "Colour" }],
} as unknown as ExhibitMeta;
const store = (exhibit: ExhibitMeta = EXHIBIT) => saveLibraryMeta({ exhibits: [exhibit] });
const draft = (field: string, over: string, text: string, more: Partial<Draft> = {}): Draft => ({ slug: "a", item: "o1", field, over: [over], text, ...more });
const keep = (...drafts: Draft[]) => opfs.put(FILE, JSON.stringify(drafts));
/** A start, up to where App has stored the parked notes. */
async function start(): Promise<ExhibitMeta> {
  await storedLink();
  forgetLibraryForTests(); forgetLinkForTests();
  let shown!: LibraryMeta;
  expect(await bootLibrary({ examples: examplesOf(), install: (m) => { shown = m; }, persist: async () => { await saveLibraryMeta(shown); return true; } })).toBeNull();
  if (hasParkedNotes("a")) await restoreParkedNotes("a", (await openExhibitAnnotationsDir("a"))!, () => alice, "/");
  await new Promise((r) => setTimeout(r, 300)); // it looks again until the store has the note
  await settled();
  return (await loadLibraryMeta())!.exhibits[0]!;
}
const notes = async () => AnnotationSession.load((await openExhibitAnnotationsDir("a"))!, alice);
async function note(comment: string, tags: string[] = []): Promise<LogicalId> {
  const session = await notes();
  const logicalId = session.createNote({ target: "https://example.org/canvas/1", body: [{ type: "TextualBody", value: comment, purpose: "commenting" }, ...tags.map((value) => ({ type: "TextualBody" as const, value, purpose: "tagging" as const }))] });
  await session.save((await openExhibitAnnotationsDir("a"))!);
  return logicalId;
}
const lost = () => typing.lost.map((d) => d.text);

it("each kind of field gets its words back as one edit, and the file goes", async () => {
  await store();
  const id = await note("Old", ["red"]);
  keep(
    draft(`note ${id} comment`, "Old", "Old and new"), draft(`note ${id} tags`, "red", "red, blue"), draft("section s1 title o1", "Title", "Title\nof two lines"),
    draft("section s1 prose o1", "Text", "Text with [a link](archie:a/#/o/o1)"), draft("reading colour name", "Colour", "Colours"),
    draft("reading colour prose", "", "Wall"), draft("item o1 label", "Item", "Item 1"),
  );
  saveLastBinding({ kind: "folder", name: "x", saved: true });
  const ex = await start();
  expect(ex.sections).toEqual([{ id: "s1", title: "Title of two lines", objectId: "o1", prose: "Text with [a link](archie:a/#/o/o1)" }]);
  expect(ex.readings).toEqual([{ id: "colour", name: "Colours", prose: "Wall" }]);
  expect(ex.objects[0]!.label).toBe("Item 1");
  const session = await notes();
  expect(session.entries).toHaveLength(3); // the note, and one revision for each of its two fields
  const [head] = session.conflictHeads(id);
  expect([commentTextOf(head!), tagsOf(head!)]).toEqual(["Old and new", ["red", "blue"]]);
  expect([opfs.text(FILE), lost()]).toEqual([undefined, []]);
  await storedLink();
  forgetLinkForTests();
  expect(await storedLink()).toEqual({ kind: "folder", name: "x", nextToken: expect.any(String) }); // the folder does not have the words yet
  const before = opfs.dump();
  await start();
  expect(opfs.dump()).toBe(before); // once
});

it("a line of the captions is still one with the words that were typed in it", async () => {
  await store();
  const session = await notes(), line = { type: "TextualBody" as const, value: "Helo", format: "text/plain", purpose: "supplementing" };
  const id = session.createNote({ target: "https://example.org/canvas/1", body: line, motivation: "supplementing" });
  await session.save((await openExhibitAnnotationsDir("a"))!);
  keep(draft(`note ${id} comment`, "Helo", "Hello"), draft(`note ${id} tags`, "", "red"));
  await start();
  expect((await notes()).conflictHeads(id)[0]!.body).toEqual([{ ...line, value: "Hello" }, { type: "TextualBody", value: "red", purpose: "tagging" }]);
});

it("a first section is made from the words in it, and not when the narrative was emptied since", async () => {
  await store({ ...EXHIBIT, sections: [] });
  keep(draft("section s-new prose o1", "", "First words"));
  expect((await start()).sections).toEqual([{ id: "s-new", title: "", objectId: "o1", prose: "First words" }]);
  await store({ ...EXHIBIT, sections: [] });
  keep(draft("section s1 prose o1", "Text", "Text and more"));
  expect((await start()).sections).toEqual([]);
  expect(lost()).toEqual(["Text and more"]);
});

it("the store has the words already: nothing is changed or said", async () => {
  await store({ ...EXHIBIT, sections: [{ id: "s1", title: "Title", objectId: "o1", prose: "Text and more, and later words" } as never] });
  const id = await note("All of it");
  const session = await notes();
  session.deleteNote(id);
  await session.save((await openExhibitAnnotationsDir("a"))!);
  keep(draft("section s1 prose o1", "Text", "Text and more"), draft(`note ${id} comment`, "", "All of it"));
  const ex = await start();
  expect(ex.sections![0]!.prose).toBe("Text and more, and later words");
  expect((await notes()).notes()).toEqual([]);
  expect([opfs.text(FILE), lost()]).toEqual([undefined, []]);
});

it("words with no place stay in the file over a start, are not tried again, and go when the person has them", async () => {
  const other: ExhibitMeta = { ...EXHIBIT, objects: [{ ...EXHIBIT.objects[0]!, id: "o2" }] }; // a new exhibit at the same address
  await store(other);
  const id = await note("Newer");
  keep(draft(`note ${id} comment`, "Old", "Old words", { item: "o2" }), draft("reading colour prose", "", "Wall"), draft("section gone title o1", "", "Gone", { item: "o2" }));
  expect(await start()).toEqual(other);
  expect(lost()).toEqual(["Old words", "Wall", "Gone"]);
  await store(); // now each would find its place
  expect((await start()).readings).toEqual(EXHIBIT.readings);
  expect(lost()).toEqual(["Old words", "Wall", "Gone"]);
  expect(JSON.parse(opfs.text(FILE)!)).toHaveLength(3);
  forgetLost();
  await settled();
  expect([opfs.text(FILE), lost()]).toEqual([undefined, []]);
});

it("over a damaged history nothing is written, and the person gets the words", async () => {
  await store();
  const id = await note("Old"), other = await note("Another");
  const history = `${PROJECT}exhibits/a/annotations/history/`;
  opfs.put(`${history}${other}.json`, "{ torn");
  keep(draft(`note ${id} comment`, "Old", "Old and new"));
  const page = opfs.text(`${history}${id}.json`);
  await start();
  expect([opfs.text(`${history}${id}.json`), hasParkedNotes("a"), lost()]).toEqual([page, false, ["Old and new"]]);
  expect(opfs.text(FILE)).toContain("Old and new");
});

it("a browser that refuses to park a note keeps the words", async () => {
  await store();
  const id = await note("Old");
  keep(draft(`note ${id} comment`, "Old", "Old and new"));
  vi.stubGlobal("localStorage", undefined);
  await start();
  expect([(await notes()).entries.length, lost()]).toEqual([1, ["Old and new"]]);
  expect(opfs.text(FILE)).toContain("Old and new");
});

it("a read-only tab changes nothing; the tab that may write gives the words back, once", async () => {
  await store();
  keep(draft("section s1 prose o1", "Text", "Text and more"));
  const before = opfs.dump();
  setWriterGate(() => false);
  await start();
  expect(opfs.dump()).toBe(before);
  setWriterGate(() => true);
  expect((await start()).sections![0]!.prose).toBe("Text and more");
  expect(opfs.text(FILE)).toBeUndefined();
});

it("a file that is damaged stops no start", async () => {
  await store();
  opfs.put(FILE, "{ torn");
  expect(await start()).toEqual(EXHIBIT);
});

/** The mark that a closing page leaves: what each field held when it was left (typing-keep.ts). */
const leave = (...drafts: Draft[]) => localStorage.setItem("archie.typed", JSON.stringify(drafts));

it("the page closed after a correction that the file does not have: the corrected words count, and nothing is said of the others", async () => {
  await store({ ...EXHIBIT, sections: [{ id: "s1", title: "Title", objectId: "o1", prose: "Text with it" } as never] });
  const id = await note("Old with it"), id2 = await note("Else"), id3 = await note("Old");
  const at = [`note ${id} comment`, "section s1 prose o1", `note ${id2} comment`, `note ${id3} comment`] as const;
  keep(...(["Old", "Text", "Old", "Old"] as const).map((over, i) => draft(at[i]!, over, `${over} wiht`, { at: 5 })));
  leave(...["Old", "Text", "Old", "Old"].map((over, i) => draft(at[i]!, "", `${over} with it`, { at: 6 })));
  await start();
  expect(lost()).toEqual(["Old with it"]); // the third: other words are there, so the person gets the last ones
  expect(commentTextOf((await notes()).conflictHeads(id3)[0]!)).toBe("Old with it"); // the browser had refused to park it
  expect((await notes()).entries).toHaveLength(4);
  expect(localStorage.getItem("archie.typed")).toBeNull(); // dealt with
});

it("a mark that is older than the file, or whose age is not known, takes nothing from the words in the file", async () => {
  await store(); // a killed browser can bring an old mark back, and a full one cannot replace it
  for (const [mark, inFile] of [[{ at: 5 }, { at: 6 }], [{ at: 5 }, {}], [{}, { at: 6 }], [{}, {}]] as Partial<Draft>[][]) {
    const id = await note("Old");
    keep(draft(`note ${id} comment`, "Old", "Old and new", inFile));
    leave(draft(`note ${id} comment`, "", "Old", mark));
    await start();
    expect([commentTextOf((await notes()).conflictHeads(id)[0]!), lost()]).toEqual(["Old and new", []]);
  }
});

/** The history of section s1: its first words at 1, and each later wording at its time. */
async function history(...later: [at: number, prose: string][]): Promise<void> {
  const key = sectionKey(asExhibitId("ex-a"), "s1");
  let { log } = appendNewSection([], { key, order: "m", objectId: "o1", title: "Title", prose: "Text", lastEditor: alice, now: 1 });
  for (const [now, prose] of later) ({ log } = appendEditSection(log, key, { prose, lastEditor: alice, now }));
  await writeStructure((await openExhibitStructureDir("a"))!, "working", log);
}
const prose = (ex: ExhibitMeta) => ex.sections![0]!.prose;

it("killed just after a section was left: its history has all the words, and the file only the first of them", async () => {
  await store();
  await history([2_000, "Text one two three"]);
  keep(draft("section s1 prose o1", "Text", "Text one tw", { at: 1_800 }));
  expect([prose(await start()), lost()]).toEqual(["Text one two three", []]);
});

it("the first section, left and killed: it is made with the words that its history has", async () => {
  await store({ ...EXHIBIT, sections: [] });
  await history([2_000, "Text one"]);
  keep(draft("section s1 prose o1", "", "Te", { at: 0 }));
  expect(prose(await start())).toBe("Text one");
});

it("words that are newer than the history of the section come back, also after an older correction of it", async () => {
  await store();
  await history([2_000, "Text one"]);
  keep(draft("section s1 prose o1", "Text", "Text one two", { at: 3_000 }));
  expect(prose(await start())).toBe("Text one two");
});

it("the section was changed in another way after the words: they come back", async () => {
  await store();
  await history([2_000, "Text"]);
  keep(draft("section s1 prose o1", "Text", "Text one", { at: 1_800 }));
  expect(prose(await start())).toBe("Text one");
});

it("the words of a section were stored, and Undo took them away: they stay away", async () => {
  await store();
  await history([2_000, "Text one"], [3_000, "Text"]);
  keep(draft("section s1 prose o1", "Text", "Text one", { at: 1_800 }));
  expect([prose(await start()), lost()]).toEqual(["Text", []]);
});

it("the mark of a field that was left again is newer than the history", async () => {
  await store();
  await history([2_000, "Text one"]);
  keep(draft("section s1 prose o1", "Text", "Text on", { at: 1_800 }));
  leave(draft("section s1 prose o1", "Text", "Text one two", { at: 2_300 }));
  expect(prose(await start())).toBe("Text one two");
});

it("words that were taken back to the stored text make no edit", async () => {
  await store();
  const id = await note("Old");
  keep(draft(`note ${id} comment`, "Old", "Old"));
  await start();
  expect((await notes()).entries).toHaveLength(1);
  expect([opfs.text(FILE), lost()]).toEqual([undefined, []]);
});

it("words that the author took back with Undo stay away; the same words, typed again after it, come back", async () => {
  await store();
  const id = await note("One", ["red"]), field = `note ${id} comment`;
  const edit = async (comment: string, tags: string[]) => {
    const session = await notes();
    session.editNote(id, { body: [{ type: "TextualBody", value: comment, purpose: "commenting" }, ...tags.map((value) => ({ type: "TextualBody" as const, value, purpose: "tagging" as const }))] });
    await session.save((await openExhibitAnnotationsDir("a"))!);
  };
  const text = async () => { const [head] = (await notes()).conflictHeads(id); return [commentTextOf(head!), tagsOf(head!)]; };
  await edit("One", ["red"]);
  const typedAt = Date.now();
  await edit("One wrong", ["red"]);
  await edit("One wrong", ["red", "blue"]);
  await edit("One", ["red"]); // Undo stores it so
  const { length } = (await notes()).entries;
  keep(draft(field, "One", "One wrong", { at: typedAt }), draft(`note ${id} tags`, "red", "red,blue", { at: typedAt }));
  await start();
  expect([(await notes()).entries.length, opfs.text(FILE), lost()]).toEqual([length, undefined, []]);

  await edit("Zero", ["red"]); // a second Undo: these words were typed over a text that is gone too
  keep(draft(field, "One", "One wrong", { at: typedAt }));
  await start();
  expect([await text(), lost()]).toEqual([["Zero", ["red"]], []]);

  keep(draft(field, "Zero", "One wrong", { at: Date.now() + 1000 }));
  await start();
  expect([await text(), lost()]).toEqual([["One wrong", ["red"]], []]);
});

it("a note with Windows line ends, which a field gives back without them, gets its words", async () => {
  await store();
  const id = await note("One\r\ntwo");
  keep(draft(`note ${id} comment`, "One\ntwo", "One\ntwo more"));
  await start();
  expect(lost()).toEqual([]);
  expect(commentTextOf((await notes()).conflictHeads(id)[0]!)).toBe("One\ntwo more");
});

it("a file with something else in it stops no start and no later write; an entry of an unknown form is shown", async () => {
  await store();
  for (const other of ["{}", "null", "3"]) {
    opfs.put(FILE, other);
    expect(await start()).toEqual(EXHIBIT);
    expect(typing.lost).toEqual([]);
  }
  opfs.put(FILE, JSON.stringify([null, 3, { text: "From a later Archie" }, draft("item o1 label", "Item", "Item 1")]));
  expect((await start()).objects[0]!.label).toBe("Item 1");
  expect(lost()).toEqual(["From a later Archie"]);
});
