// S-2 (THERMO-NUCLEAR narrative phase-2): the test that would have caught MF-1 — the index-AV dead-end
// trap. The escape contract (ADR-0016 §137 precision-in/escape-out, §223 anti-trap): a narrative LEADS,
// the object grid stays reachable BEHIND it as an index, and EVERY object opened from that index — image
// OR AV — has a step back to the index. The image branch always had `Reader.onback`; the AV branch did
// NOT (MediaPlayer had no `onback`), stranding a visitor in a single-exhibit narrative that mixes media.
//
// HARNESS GAP (NOTE, not a fabricated pass): the viewer's vitest runs in the default NODE env.
// happy-dom is available per file, but there is no component-mount harness. So we CANNOT mount these
// components and click through spine → index → object → back. The cheapest MEANINGFUL guard instead asserts
// the escape WIRING structurally off the Svelte AST: (1) MediaPlayer declares an `onback` prop, and (2) the
// ExhibitView index-AV branch passes `onback` to it — symmetric to the image branch's `Reader.onback`.
// A full spine→index→AV-object→back INTERACTION walk is OWED once a component-mount harness is added to the viewer.
import { describe, it, expect } from "vitest";
import { instancesOf, propsOf } from "./svelte-ast.js";

describe("narrative index escape contract (S-2 / MF-1 — ADR-0016 §137/§223)", () => {
  it("MediaPlayer exposes an optional onback escape prop", () => {
    // The whole MF-1 fix: AV opened from the index needs a way back, like the image Reader's onback.
    expect(propsOf("./MediaPlayer.svelte", "MediaPlayer.svelte")).toContain("onback");
  });

  it("ExhibitView wires onback on the index-AV MediaPlayer (the previously-trapped branch)", () => {
    const instances = instancesOf("./ExhibitView.svelte", "ExhibitView.svelte", "MediaPlayer");
    // Exactly one MediaPlayer instance carries onback — the index-AV branch. (The top-level single-AV
    // branch carries no onback by design: it is the leading surface, not a side-trip off the index.)
    expect(instances.length).toBeGreaterThan(0); // a matcher that finds nothing must fail, not pass
    const withBack = instances.filter((attrs) => attrs.includes("onback"));
    expect(withBack).toHaveLength(1);
    // That instance is a real AV player (object/annotations), not a stub — guards against a wiring typo.
    expect(withBack[0]).toEqual(expect.arrayContaining(["object", "annotations", "onback"]));
  });

  it("the image-object escape (Reader.onback) is still wired — the path MF-1 mirrors", () => {
    // The index→image→back leg that already worked, asserted alongside so the pair is covered.
    const readers = instancesOf("./ExhibitView.svelte", "ExhibitView.svelte", "Reader");
    expect(readers.some((attrs) => attrs.includes("onback"))).toBe(true);
  });
});
