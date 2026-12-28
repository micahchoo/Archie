import { describe, it, expect } from "vitest";
import { publishLibrary, loadLibrary, type PublishResult } from "./site.js";
import { MemoryFilesystem } from "../fs/memory.js";
import { readJson, readText } from "../fs/test-read.js";
import { appendNew, appendEdit } from "../spine/log.js";
import { AnnotationSession } from "../session/session.js";
import { asClientId, asExhibitId, asLibraryId, asObjectId, type LogicalId } from "../wadm/brand.js";
import { encodeLinkRef, type LinkTarget } from "../link/link.js";
import type { Exhibit, Library } from "../model/model.js";
import type { AnnotationLog, AnnotationRecord } from "../wadm/types.js";

// Which `archie:` links a published copy keeps. The exhibit "from" holds one note, which cites `target`.
// The library was written at one address and is published at another, as Studio always does.

const alice = asClientId("alice");
const WORKING = "https://working.example/";
const BASE = "https://u.gh.io/lib/";
const VIEWER = "https://viewer.example/";

const exhibit = (slug: string, over: Partial<Exhibit> = {}): Exhibit => ({
  id: asExhibitId(`ex-${slug}`), slug, title: slug,
  objects: [{ id: asObjectId("o1"), source: "https://img/x.jpg", label: "O1", width: 9, height: 9 }],
  ...over,
});
const noteOn = (canvas: string, text: string) => ({ target: `${WORKING}${canvas}`, body: { type: "TextualBody" as const, value: text }, lastEditor: alice, modifiedAt: "t" });
const citing = (target: LinkTarget) => `See [the words](${encodeLinkRef(target)}).`;
const bodyOf = (r: AnnotationRecord) => (r.body as { value: string }).value;

async function publishCite(target: LinkTarget, others: Exhibit[], logs: Record<string, AnnotationLog> = {}, fromSections?: Exhibit["sections"]) {
  const from = appendNew([], noteOn("from/canvas/o1", citing(target)));
  const library: Library = { id: asLibraryId("lib"), exhibits: [exhibit("from", fromSections ? { sections: fromSections } : {}), ...others] };
  const all: Record<string, AnnotationLog> = { "ex-from": from.log, ...logs };
  const fs = new MemoryFilesystem();
  const result: PublishResult = await publishLibrary(fs, library, (id) => all[id] ?? [], { baseUrl: BASE, viewerBase: VIEWER });
  const page = await readJson(fs, "from/canvas/o1/annotations.json");
  return { fs, text: page.items[0].body.value as string, broken: result.brokenLinks, fromId: from.record.logicalId };
}
const live = (route: string) => `See [the words](${VIEWER}#/${route}).`;
const PLAIN = "See the words.";

describe("a link to an exhibit without notes", () => {
  const to = exhibit("to", { sections: [{ id: "s1", title: "One", objectId: "o1" }] });
  it.each([
    ["the exhibit", { exhibitSlug: "to" }, "to"],
    ["its object", { exhibitSlug: "to", objectId: "o1" }, "to/o/o1"],
    ["its section", { exhibitSlug: "to", rangeId: "s1" }, "to/s/s1"],
  ] as const)("%s stays a link", async (_what, target, route) => {
    const { text, broken } = await publishCite(target, [to]);
    expect(text).toBe(live(route));
    expect(broken).toEqual([]);
  });

  it("an exhibit without objects is still an exhibit", async () => {
    const { text, broken } = await publishCite({ exhibitSlug: "to" }, [exhibit("to", { objects: [] })]);
    expect(text).toBe(live("to"));
    expect(broken).toEqual([]);
  });
});

describe("a link to something that is gone becomes plain text and is reported", () => {
  // "to" has a live note, so that the exhibit's own presence cannot decide the answer.
  const other = appendNew([], noteOn("to/canvas/o1", "another note")).log;
  const expectGone = async (target: LinkTarget, log: AnnotationLog = other) => {
    const { text, broken, fromId } = await publishCite(target, [exhibit("to")], { "ex-to": log });
    expect(text).toBe(PLAIN);
    expect(broken).toEqual([{ exhibitSlug: "from", logicalId: fromId, target }]);
  };
  it("an object", () => expectGone({ exhibitSlug: "to", objectId: "removed" }));
  it("a section", () => expectGone({ exhibitSlug: "to", rangeId: "removed" }));
  it("an exhibit", () => expectGone({ exhibitSlug: "removed" }));
  it("a deleted note", async () => {
    const s = new AnnotationSession(alice, other);
    const id = s.notes()[0]!.logicalId;
    s.deleteNote(id);
    await expectGone({ exhibitSlug: "to", noteLogicalId: id }, s.entries);
  });
  it("a note on an object that the exhibit no longer has: no page holds that note", async () => {
    const { log, record } = appendNew(other, noteOn("to/canvas/removed", "left behind"));
    await expectGone({ exhibitSlug: "to", noteLogicalId: record.logicalId }, log);
  });
});

describe("a link to a note that is still there", () => {
  const first = appendNew([], noteOn("to/canvas/o1", "first words"));
  const id: LogicalId = first.record.logicalId;
  const expectLive = async (log: AnnotationLog, others = [exhibit("to")], logs: Record<string, AnnotationLog> = {}) => {
    const { text, broken } = await publishCite({ exhibitSlug: "to", noteLogicalId: id }, others, { "ex-to": log, ...logs });
    expect(text).toBe(live(`to/a/${id}`));
    expect(broken).toEqual([]);
  };
  it("survives an edit of the note: the link names the note, not a version", () =>
    expectLive(appendEdit(first.log, id, { body: { type: "TextualBody", value: "other words" }, lastEditor: alice }).log));
  it("comes back when a deleted note is restored", async () => {
    const s = new AnnotationSession(alice, first.log);
    s.deleteNote(id);
    s.restoreNote(id, first.record);
    s.editNote(id, { body: { type: "TextualBody", value: "back again" } });
    await expectLive(s.entries);
  });
  it("stays while one side of an unresolved merge keeps the note", () => {
    const deleted = new AnnotationSession(alice, first.log);
    deleted.deleteNote(id);
    const edited = appendEdit(first.log, id, { body: { type: "TextualBody", value: "kept" }, lastEditor: alice });
    return expectLive([...edited.log, deleted.entries.at(-1)!]);
  });
  it("is not confused by a second exhibit that holds a note with the same id", () =>
    expectLive(first.log, [exhibit("twin"), exhibit("to")], { "ex-twin": appendNew([], { ...noteOn("twin/canvas/o1", "twin"), logicalId: id }).log }));
  it("survives a new title for the exhibit", () => expectLive(first.log, [exhibit("to", { title: "A new title" })]));
  it("stays when the exhibit is hidden from the gallery: its page is published", async () => {
    await expectLive(first.log, [exhibit("to", { unlisted: true })]);
    const { fs } = await publishCite({ exhibitSlug: "to" }, [exhibit("to", { unlisted: true })]);
    expect((await readJson(fs, "to/manifest.json")).type).toBe("Manifest");
  });
});

describe("the authored link is not damaged by a save", () => {
  it.each([
    ["an exhibit that this copy leaves out", { exhibitSlug: "left-out" }],
    ["a deleted note", { exhibitSlug: "from", noteLogicalId: "gone" as LogicalId }],
  ] as [string, LinkTarget][])("to %s: the reader gets text, the author gets the link back", async (_what, target) => {
    const { fs, text, broken } = await publishCite(target, [], {}, [{ id: "s1", title: "One", objectId: "o1", prose: citing(target) }]);
    expect(text).toBe(PLAIN);
    expect(broken.map((b) => b.target)).toEqual([target, target]); // the section and the note
    const { library, logs } = await loadLibrary(fs);
    expect(library.exhibits[0]!.sections![0]!.prose).toBe(citing(target));
    expect(logs.from!.map(bodyOf)).toEqual([citing(target)]);
  });
});

describe("a copy that carries its viewer leads to nothing but itself", () => {
  const to = exhibit("to", { objects: [{ id: asObjectId("o1"), source: "https://img/x.jpg", label: "O1", width: 9, height: 9 }, { id: asObjectId("bare"), source: "https://img/y.jpg", label: "Bare", width: 9, height: 9 }] });
  const target: LinkTarget = { exhibitSlug: "to", objectId: "bare" };
  const publish = async (baseUrl: string, own = true) => {
    const { log } = appendNew([], noteOn("from/canvas/o1", citing(target)));
    const library: Library = { id: asLibraryId("lib"), exhibits: [exhibit("from", { sections: [{ id: "s1", title: "One", objectId: "o1", prose: citing({ exhibitSlug: "to" }) }] }), to] };
    const fs = new MemoryFilesystem();
    await publishLibrary(fs, library, (id) => (id === "ex-from" ? log : []), {
      baseUrl, ...(own ? { viewerBase: VIEWER, getViewerBundle: async () => new Map<string, string>([["archie-viewer.js", "/*! Archie reader */"]]) } : {}),
    });
    const note: string = (await readJson(fs, "from/canvas/o1/annotations.json")).items[0].body.value;
    const section: string = (await readJson(fs, "from/manifest.json")).structures[0].summary.none[0];
    return { read: (path: string) => readText(fs, path), note, section };
  };
  it("with its own address in the data", async () => {
    const { note, section } = await publish(BASE);
    expect(note).toBe(`See [the words](${BASE}viewer.html#/to/o/bare).`);
    expect(section).toBe(`See [the words](${BASE}viewer.html#/to).`);
  });
  it("without one when it has none", async () => expect((await publish("")).note).toBe("See [the words](viewer.html#/to/o/bare)."));
  it("a copy without a viewer leads to its text pages", async () => expect((await publish("", false)).note).toBe("See [the words](to/index.html#object-bare)."));
  it("a text page leads to a text page beside it, and the item is there", async () => {
    const { read } = await publish(BASE);
    const page = await read("from/index.html");
    expect(page).toContain("(../to/index.html#object-bare)"); // the default page does not make links of markdown
    expect(page).toContain("(../to/index.html)");
    expect(page).not.toContain(VIEWER);
    expect(await read("to/index.html")).toContain('id="object-bare"');
  });
});
