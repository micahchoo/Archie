// The STRUCTURAL half of Archie-dbbc / Archie-01a6 — asserted off the Svelte AST, the same way
// narrative-escape.test.ts asserts the index-escape wiring. (note-tags.test.ts shows how to mount these
// components under happy-dom, for a contract that needs a click but no layout.) The BEHAVIOUR — the sheet showing one copy of the note, the
// canvas nav present in all four sidebar/mode states — is driven in `e2e/note-surface.spec.ts` and
// `e2e/object-nav.spec.ts`, which is where it belongs; jsdom could not hit-test or lay out either.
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

describe("Archie-01a6 — which reader steps objects from its sidebar", () => {
  it("the Reader's sidebar footer is the way UP only — its canvas chrome owns stepping", () => {
    // Reader keeps SidebarObjectNav for "Back to Exhibit" and deliberately does NOT hand it the
    // sibling list: two object steppers in one reader is the disagreement V23 measured.
    const instances = instancesOf("./Reader.svelte", "Reader.svelte", "SidebarObjectNav");
    expect(instances).toHaveLength(1);
    expect(instances[0]).toEqual(["onoverview"]);
  });

  it("MediaPlayer OPTS IN — the AV path keeps its stepper", () => {
    // The other half of the same decision, and the one with a stranded user behind it. The argument
    // for making the stepper opt-in rather than deleting it is precisely that MediaPlayer is the
    // sanctioned opter: an AV object has a waveform and a transcript, not an OSD canvas, so 01a6's
    // "put the nav where the thing it navigates lives" has nowhere else to land there. Delete these
    // props and an AV reader in a multi-object exhibit has no way to the next object at all.
    //
    // Asserted here rather than left to the driven suite because MediaPlayer is not this slice's
    // territory: this pins what it is OWED, so a future edit to SidebarObjectNav's prop surface that
    // silently drops the AV path fails in this repo's cheapest gate rather than in a reader's hands.
    const instances = instancesOf("./MediaPlayer.svelte", "MediaPlayer.svelte", "SidebarObjectNav");
    expect(instances).toHaveLength(1);
    // All three stepper props, or `stepper` stays false and the control never renders.
    expect(instances[0]).toEqual(expect.arrayContaining(["siblings", "currentId", "onstep", "onoverview"]));
  });

  it("SidebarObjectNav still ACCEPTS the stepper props MediaPlayer passes", () => {
    // The pair to the above: the opt-in is a handshake, and either side going quiet breaks it. A prop
    // passed to a component that no longer declares it is exactly the wiring class svelte-check is
    // blind to (.claude/rules/two-typescript-compilers.md).
    const props = propsOf("./SidebarObjectNav.svelte", "SidebarObjectNav.svelte");
    expect(props).toEqual(expect.arrayContaining(["siblings", "currentId", "onstep", "onoverview"]));
  });
});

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
