// The STRUCTURAL half of Archie-dbbc / Archie-01a6 — asserted off the Svelte AST, the same way
// narrative-escape.test.ts asserts the index-escape wiring. (note-tags.test.ts shows how to mount these
// components under happy-dom, for a contract that needs a click but no layout.) The BEHAVIOUR —
// the sheet showing one copy of the note, one stepper on every surface — is driven in
// `e2e/note-surface.spec.ts` and `e2e/object-nav.spec.ts`, which is where it belongs; jsdom could not hit-test or lay out either.
//
// What this file is FOR is the gap `.claude/rules/two-typescript-compilers.md` documents: svelte-check
// is blind to prop WIRING. A prop can be typed and not bound and nothing static complains, and a prop can
// be removed from a component while a host still passes it, or the other way round.
import { describe, it, expect } from "vitest";
import { instancesOf, propsOf } from "./svelte-ast.js";

const READERS: Array<[string, string]> = [
  ["./Reader.svelte", "Reader.svelte"],
  ["./NarrativeReader.svelte", "NarrativeReader.svelte"],
];

describe("Archie-dbbc — the sheet is the same note, not a text snapshot", () => {
  it("the props the sheet is built from are really declared", () => {
    // svelte-check does not see a prop that is passed and not declared.
    expect(propsOf("./NotePopup.svelte", "NotePopup.svelte")).toContain("size");
    expect(propsOf("./ReadingSheet.svelte", "ReadingSheet.svelte")).toContain("eyebrow");
  });

  it("ReadingSheet renders NotePopup at sheet size", () => {
    const instances = instancesOf("./ReadingSheet.svelte", "ReadingSheet.svelte", "NotePopup");
    expect(instances).toHaveLength(1);
    expect(instances[0]).toContain("size");
    // Everything the card shows reaches the sheet. Before this, the sheet took only `text`, so a note's
    // media, tags and geo readout silently disappeared the moment a reader asked to see MORE of it.
    expect(instances[0]).toEqual(
      expect.arrayContaining(["eyebrow", "text", "media", "tags", "geoCoord"]),
    );
  });

  it("MediaPlayer mounts the same sheet and lightbox as the image readers", () => {
    expect(instancesOf("./MediaPlayer.svelte", "MediaPlayer.svelte", "NoteOverlays")).toEqual([["surface"]]);
  });

  it.each(READERS)("%s hands the sheet the same fields it hands the card", (rel, file) => {
    // The sheet is mounted by NoteOverlays, so the reader must mount that exactly once, from the
    // surface that also feeds its card.
    // The identity guard, structurally: whatever the card is given, the sheet is given. If a future
    // field lands on the card alone, the sheet stops being "the same note at a larger size" and V64
    // starts growing back. (The e2e spec asserts the rendered strings are equal; this catches the
    // wiring before it ever renders.)
    const card = instancesOf(rel, file, "NotePopup");
    expect(instancesOf(rel, file, "NoteOverlays")).toEqual([["surface"]]);
    const sheet = instancesOf("./NoteOverlays.svelte", "NoteOverlays.svelte", "ReadingSheet");
    expect(card).toHaveLength(1);
    expect(sheet).toHaveLength(1);
    const CONTENT = ["eyebrow", "text", "media", "tags", "geoCoord"];
    for (const field of CONTENT) {
      expect(card[0], `card is missing ${field}`).toContain(field);
      expect(sheet[0], `sheet is missing ${field}`).toContain(field);
    }
  });
});
