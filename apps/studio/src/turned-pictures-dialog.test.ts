import { render } from "svelte/server";
import { expect, it } from "vitest";
import TurnedPicturesDialog from "./TurnedPicturesDialog.svelte";

const says = (labels: string[], notes: number) => render(TurnedPicturesDialog, { props: { labels, notes, onanswer: () => {} } }).body;

it("names the turned pictures, and only the first three of many", () => {
  expect(says(["Map of 1890"], 1)).toContain("“Map of 1890” was turned after it was added. Notes from a file made before that would stand in the wrong place.");
  expect(says(["Map", ""], 2)).toContain("“Map” and “Untitled” were turned after they were added.");
  expect(says(["a", "b", "c", "d", "e"], 9)).toContain("“a”, “b”, “c” and 2 more were turned");
});

it("says of a new file what it is", () => {
  const body = render(TurnedPicturesDialog, { props: { labels: ["Map"], notes: 1, replaced: true, onanswer: () => {} } }).body;
  expect(body).toContain("Is this note for the new picture?");
  expect(body).toContain("“Map” got another file after it was added.");
});
