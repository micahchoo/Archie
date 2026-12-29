import { expect, it } from "vitest";
import { AnnotationSession, asClientId, type LogicalId } from "@render/core";
import { replaceQuestion } from "./replace-question.js";

const ben = asClientId("ben");
const note = (value: string) => ({ target: "https://archie.demo/x/canvas/o", body: { type: "TextualBody" as const, value, purpose: "commenting" as const } });
const exhibit = (slug: string, log: AnnotationSession, objects = 1) => ({ slug, title: slug, objects: Array.from({ length: objects }, (_, i) => ({ id: `${slug}.o${i}` })), log: log.entries });
const file = (slugs: string[], logs: Record<string, AnnotationSession>) =>
  ({ library: { exhibits: slugs.map((slug) => ({ slug, objects: [{ id: `${slug}.o0` }] })) }, logs: Object.fromEntries(Object.entries(logs).map(([k, s]) => [k, s.entries])) });

it("counts what goes, and says nothing of the difference when the two are not the same work", () => {
  const mine = new AnnotationSession(ben);
  mine.createNote(note("A hand"));
  const q = replaceQuestion({ title: "Lagos", exhibits: [exhibit("a", mine, 3), exhibit("b", new AnnotationSession(ben), 1)] }, file(["z"], {}), "z.archie.zip", ben);
  expect(q).toEqual({ library: "“Lagos”", opening: "z.archie.zip", holds: "2 exhibits, 4 items and 1 note", onlyHere: null });
});

it("names the notes and exhibits that another version of this library lacks, a note with newer text included", () => {
  const ada = new AnnotationSession(asClientId("ada"));
  const shared: LogicalId = ada.createNote(note("Shared")), kept = ada.createNote(note("Kept"));
  const mine = new AnnotationSession(ben, ada.entries);
  mine.editNote(shared, { body: note("Shared, and **more**").body });
  mine.createNote(note("Look at\nthe hand"));
  const q = replaceQuestion({ title: "L", exhibits: [exhibit("a", mine), exhibit("Maps", new AnnotationSession(ben))] }, file(["a"], { a: ada }), "ada.zip", ben);
  expect(kept).toBeTruthy();
  expect(q.onlyHere).toMatch(/^2 notes \(.*\) and 1 exhibit \(“Maps”\)$/);
  expect(q.onlyHere).toContain("“Shared, and more”");
  expect(q.onlyHere).toContain("“Look at the hand”");
});

it("an exhibit that only got another address since is not one that the file lacks", () => {
  const log = new AnnotationSession(ben);
  log.createNote(note("A hand"));
  const renamed = { ...exhibit("letters", log), slug: "post" };
  expect(replaceQuestion({ title: "L", exhibits: [renamed, exhibit("a", log)] }, file(["letters", "a"], { letters: log }), "old.zip", ben).onlyHere).toBe(null);
});
