import { afterEach, describe, it, expect, vi } from "vitest";
import {
  AnnotationSession, asClientId, buildLinkIndex, commentTextOf, parseLinkRef, targetSource, validateLink, workingToLibrary,
  type AnnotationRecord, type LinkTarget, type LogicalId,
} from "@render/core";
import { copyOfExample, storeCopy } from "./keep-copy.js";
import { NotStoredError } from "./library-meta.svelte.js";
import { resetSaveQueueForTests, saveStatus } from "./save-queue.svelte.js";
import { DEFAULT_EXHIBITS } from "./example-exhibits.js";
import { BASE, rectSel, seededFor } from "./seed-data.js";
import { openExhibitAnnotationsDir, type ExhibitMeta } from "./store.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";

const alice = asClientId("alice");
const example: ExhibitMeta = {
  id: "ex-guide", slug: "guide", title: "Guide", seedVersion: 1,
  objects: [{ id: "ex-guide.o1", source: "https://img/1.jpg", label: "Plate" }],
  sections: [{ id: "s1", title: "One", objectId: "ex-guide.o1" }],
};
const CANVAS = `${BASE}guide/canvas/ex-guide.o1`;
const text = (value: string) => ({ type: "TextualBody" as const, value, purpose: "commenting" });

/** Keep a copy as App does: make it, then create its notes in a session of its own. */
function keep(ex: ExhibitMeta, session: AnnotationSession, taken: string[] = []) {
  const { exhibit, notes } = copyOfExample(ex, session.notes(), (slug) => taken.includes(slug));
  const own = new AnnotationSession(alice);
  for (const n of notes) own.createNote(n);
  const library = workingToLibrary({ id: "lib", title: "Mine", exhibits: [exhibit] } as Parameters<typeof workingToLibrary>[0]);
  return { exhibit, notes: own.notes(), index: buildLinkIndex(library.exhibits, () => own.entries) };
}
const words = (n: AnnotationRecord): string => commentTextOf(n) ?? "";
const linksIn = (md: string): string[] => [...md.matchAll(/\((archie:[^)]*)\)/g)].map((m) => m[1]!);
const noteSaying = (notes: AnnotationRecord[], start: string) => notes.find((n) => words(n).startsWith(start))!;

describe("copyOfExample", () => {
  // The first note is cited by a later one and cites a later one, so the order of creation cannot matter.
  function linked() {
    const s = new AnnotationSession(alice);
    const first = s.createNote({ target: rectSel(CANVAS, 1, 2, 3, 4), body: [text("placeholder")] });
    const whole = s.createNote({ target: CANVAS, body: [text(`Whole [a](archie:guide/#/a/${first})`), { type: "TextualBody", value: "plate", purpose: "tagging" }] });
    s.editNote(first, { body: text(`First [b](archie:guide/#/a/${whole}) [c](archie:guide/#/a/${whole}?xywh=pixel:1,2,3,4) [d](archie:guide/#/a/${whole}?t=10,20) [e](archie:guide/) [f](archie:guide/#/o/ex-guide.o1) [g](archie:guide/#/s/s1)`) });
    return { s, first, whole };
  }

  it("makes each link into the example a link to the same thing in the copy", () => {
    const { s } = linked();
    const copy = keep(example, s);
    const first = noteSaying(copy.notes, "First"), whole = noteSaying(copy.notes, "Whole");
    expect(linksIn(words(first))).toEqual([
      `archie:guide-copy/#/a/${whole.logicalId}`,
      `archie:guide-copy/#/a/${whole.logicalId}?xywh=pixel:1,2,3,4`,
      `archie:guide-copy/#/a/${whole.logicalId}?t=10,20`,
      "archie:guide-copy/",
      "archie:guide-copy/#/o/ex-guide.o1",
      "archie:guide-copy/#/s/s1",
    ]);
    expect(linksIn(words(whole))).toEqual([`archie:guide-copy/#/a/${first.logicalId}`]);
    for (const n of copy.notes) for (const l of linksIn(words(n))) expect(validateLink(parseLinkRef(l)!, copy.index), l).toBe(true);
  });

  it("does the same in section prose, and leaves the example as it was", () => {
    const { s, first } = linked();
    const prose = `See [it](archie:guide/#/a/${first}) and [all](archie:guide/).`;
    const ex = { ...example, sections: [{ ...example.sections![0]!, prose }] };
    const copy = keep(ex, s);
    const id = noteSaying(copy.notes, "First").logicalId;
    expect(copy.exhibit.sections![0]!.prose).toBe(`See [it](archie:guide-copy/#/a/${id}) and [all](archie:guide-copy/).`);
    expect(ex.sections[0]!.prose).toBe(prose);
  });

  it("leaves every other link and word as it was written", () => {
    const s = new AnnotationSession(alice);
    const written = "archie:guide/ [near](archie:guide-2/#/o/o1) [far](archie:voynich) [t](archie:voynich/#/a/X?t=5) [web](https://x.org/guide/) [bad](archie:guide/#/z)";
    s.createNote({ target: CANVAS, body: text(written) });
    expect(words(keep(example, s).notes[0]!)).toBe(written);
  });

  it("gives the copy's notes ids of their own, so that two copies share none", () => {
    const { s, first, whole } = linked();
    const one = keep(example, s), two = keep(example, s, ["guide-copy"]);
    expect(two.exhibit).toMatchObject({ slug: "guide-copy-2", id: "ex-guide-copy-2" });
    expect(new Set<LogicalId>([first, whole, ...one.notes.map((n) => n.logicalId), ...two.notes.map((n) => n.logicalId)]).size).toBe(6);
  });

  it("puts a note on a whole object on the copy's object", () => {
    const { s } = linked();
    expect(keep(example, s).notes.map(targetSource)).toEqual([`${BASE}guide-copy/canvas/ex-guide.o1`, `${BASE}guide-copy/canvas/ex-guide.o1`]);
  });

  it.each(DEFAULT_EXHIBITS.map((e) => [e.slug, e] as const))("keeps no link to %s in a copy of it", async (slug, ex) => {
    const copy = keep(ex, await seededFor(alice, slug)!());
    const all = [...copy.notes.map(words), ...(copy.exhibit.sections ?? []).map((x) => x.prose ?? "")].flatMap(linksIn);
    const targets = all.map((l) => parseLinkRef(l) as LinkTarget);
    expect(targets.filter((t) => t.exhibitSlug === slug)).toEqual([]);
    for (const t of targets.filter((t) => t.exhibitSlug === copy.exhibit.slug)) expect(validateLink(t, copy.index)).toBe(true);
    for (const n of copy.notes) expect(targetSource(n).startsWith(`${BASE}${copy.exhibit.slug}/`)).toBe(true);
  });
});

describe("storeCopy", () => {
  afterEach(() => { resetSaveQueueForTests(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
  const storedNotes = async (slug: string) => (await AnnotationSession.load((await openExhibitAnnotationsDir(slug))!, alice)).notes().length;

  it("stores the notes before the exhibit, and leaves neither when one of them cannot be stored", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const opfs = stubOpfs();
    stubLocalStorage();
    const shown = new AnnotationSession(alice);
    shown.createNote({ target: CANVAS, body: [text("Kept")] });
    const copy = copyOfExample(example, shown.notes(), () => false), { slug } = copy.exhibit;
    const add = vi.fn(async () => { expect(await storedNotes(slug)).toBe(1); });

    expect(await storeCopy(copy, () => alice, add)).toBe(true);
    expect(await storedNotes(slug)).toBe(1);

    await expect(storeCopy(copy, () => alice, async () => { throw new NotStoredError("no"); })).rejects.toThrow(NotStoredError);
    expect(await storedNotes(slug)).toBe(0);

    opfs.full(true);
    add.mockClear();
    await expect(storeCopy(copy, () => alice, add)).rejects.toThrow(/wasn't created.*no space left/);
    expect(add).not.toHaveBeenCalled();
    expect(saveStatus.unstored).toBeNull(); // Try again has nothing to store
  });
});
