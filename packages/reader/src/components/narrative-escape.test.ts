// The way out of an item (ADR-0016): an exhibit with a narrative opens with it, its items stay reachable, and every
// item opened from them, a picture or a recording, has a step back. A recording once had none. Read off the Svelte
// AST, because svelte-check does not see a prop that is passed and not declared. The walk itself is in
// apps/viewer/e2e/narrative.spec.ts and canvas-keyboard.spec.ts.
import { describe, it, expect } from "vitest";
import { instancesOf, propsOf } from "./svelte-ast.js";

describe("the way out of an item", () => {
  it.each(["Reader", "MediaPlayer"])("%s takes it, and ExhibitView gives it", (name) => {
    expect(propsOf(`./${name}.svelte`, `${name}.svelte`)).toContain("onup");
    const instances = instancesOf("./ExhibitView.svelte", "ExhibitView.svelte", name);
    expect(instances).toHaveLength(1); // one place for an item, whatever it was opened from
    expect(instances[0]).toEqual(expect.arrayContaining(["object", "annotations", "onup"]));
  });
});
