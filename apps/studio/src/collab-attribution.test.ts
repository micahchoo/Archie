import { describe, it, expect } from "vitest";
import { AnnotationSession, asClientId, type AnnotationRecord, type ClientId } from "@render/core";
import { byline, distinctEditors, editorLabel, peopleIn, relativeTime } from "./collab-attribution.js";

// Fixture shape matches what every call site needs (Pick<AnnotationRecord, "lastEditor" | "modifiedAt">,
// both fields non-optional on the real model). Individual tests still pass `undefined` at the call site
// to exercise collab-attribution.ts's defensive fallbacks (an absent stamp/time) — real AnnotationRecords
// always carry both, but legacy/imported data is not guaranteed to, which is exactly what those fallbacks
// are for. The casts below are type-only; the runtime value stays `undefined` for those cases.
const rec = (lastEditor?: string, modifiedAt?: string): Pick<AnnotationRecord, "lastEditor" | "modifiedAt"> =>
  ({ lastEditor: lastEditor as unknown as ClientId, modifiedAt: modifiedAt as unknown as string });

describe("distinctEditors", () => {
  it("folds an absent stamp to one 'unknown' bucket", () => {
    expect(distinctEditors([rec("meera"), rec(undefined), rec(undefined)])).toEqual(new Set(["meera", "unknown"]));
  });
});

describe("editorLabel — the stamp IS the chosen name", () => {
  const you = asClientId("me");
  it("your own edits read 'You'", () => {
    expect(editorLabel("me", you)).toBe("You");
  });
  it("a chosen name shows verbatim", () => {
    expect(editorLabel("Meera", you)).toBe("Meera");
  });
  it("without a name it says so, and never 'You': two people who gave none look the same", () => {
    expect(editorLabel("anonymous", you)).toBe("No name");
    expect(editorLabel(undefined, you)).toBe("No name");
    expect(editorLabel("anonymous", asClientId("anonymous"))).toBe("No name");
  });
  it("a long opaque id falls back to a short prefix", () => {
    expect(editorLabel("01hzzk9q8r7m4v2b3n5x6y7z8w", you)).toBe("01hzzk…");
  });
});

describe("relativeTime — coarse 'N ago' buckets", () => {
  const now = Date.parse("2026-07-19T12:00:00Z");
  it.each([
    ["2026-07-19T11:59:30Z", "just now"], // under 45 s
    ["2026-07-19T11:30:00Z", "30m ago"],
    ["2026-07-19T09:00:00Z", "3h ago"],
    ["2026-07-17T12:00:00Z", "2d ago"],
    ["2026-06-14T12:00:00Z", "5w ago"],
  ])("%s → %s", (iso, expected) => { expect(relativeTime(iso, now)).toBe(expected); });
  it("absent / unparseable → empty", () => {
    expect(relativeTime(undefined, now)).toBe("");
    expect(relativeTime("not-a-date", now)).toBe("");
  });
});

describe("byline: who wrote a note", () => {
  const anna = asClientId("Anna"), you = asClientId("Teacher"), text = (value: string) => ({ type: "TextualBody" as const, value });
  function written(by: ClientId) {
    let now = by;
    const log = new AnnotationSession(() => now), id = log.createNote({ target: "https://example.org/c", body: text("A quay") });
    const say = () => byline(log.notes()[0]!, log.versionsOf(id), you);
    return { log, id, say, as: (next: ClientId) => { now = next; }, people: () => [...peopleIn(log.notes(), (n) => log.versionsOf(n.logicalId))] };
  }
  it("is one name while the same person wrote all of it, also after a tag of somebody else", () => {
    const { log, id, say, as, people } = written(anna);
    as(you);
    log.editNote(id, { body: [text("A quay"), { type: "TextualBody", value: "grade 4", purpose: "tagging" }] });
    expect(say()).toBe("Anna · just now");
    expect(people()).toEqual(["Anna"]);
  });
  it("says who began it when somebody else wrote the words that it has now, and both count as people", () => {
    const { log, id, say, as, people } = written(anna);
    as(you);
    log.editNote(id, { body: text("A quay at noon") });
    expect(say()).toBe("Note by Anna · Last edited by You · just now");
    expect(people()).toEqual(["Teacher", "Anna"]);
  });
  it("has the time of the words, and not that of a later tag", () => {
    const { log, id } = written(anna), now = Date.parse("2026-07-19T12:00:00Z");
    log.editNote(id, { reading: "r1" });
    const [first, second] = log.versionsOf(id).map((v, i) => ({ ...v, modifiedAt: ["2026-07-17T12:00:00Z", "2026-07-19T11:59:59Z"][i]! })) as [AnnotationRecord, AnnotationRecord];
    expect(byline(second, [first, second], you, now)).toBe("Anna · 2d ago");
    expect(byline(second, [second], you, now)).toBe("Anna · just now"); // the first version is not here
  });
  it("says that a beginning has no name, so nobody takes the next person for its writer", () => {
    const { log, id, say, as, people } = written(asClientId("anonymous"));
    as(anna);
    log.editNote(id, { body: text("More") });
    expect(say()).toBe("Note without a name · Last edited by Anna · just now");
    expect(people()).toHaveLength(2);
  });
  it("is one name when the writer gave it after the beginning", () => {
    const { log, id, say, as, people } = written(asClientId("anonymous"));
    as(anna);
    log.editNote(id, { signs: true });
    log.editNote(id, { body: text("More") });
    expect(say()).toBe("Anna · just now");
    expect(people()).toEqual(["Anna"]);
  });
  it("says nothing of a beginning that is not known", () => {
    const { log, id, as } = written(asClientId("anonymous"));
    as(anna);
    log.editNote(id, { body: text("More") });
    const now = log.notes()[0]!;
    expect(byline({ ...now, parent: null }, [{ ...now, parent: null }], you)).toBe("Anna · just now");
  });
});
