// When a browser sends blur and `change` is a matter of the browser: e2e/typed-text.spec.ts covers that part.
import { describe, expect, it } from "vitest";
import { createTypedText } from "./typed-text.js";
import { createViewState } from "./view-state.svelte.js";

/** A page and a field in it. Node's EventTarget has no tree, so the field hands its events to the page first,
 *  as capture does, and then runs its own handler. */
function setUp() {
  const page = new EventTarget(), given: string[] = [];
  const typed = createTypedText(page);
  const field = (onGive: (text: string) => void = (t) => void given.push(t)) => {
    const el = { value: "", dispatchEvent(e: Event) {
      let stopped = false;
      Object.defineProperties(e, { target: { value: el }, stopImmediatePropagation: { value: () => { stopped = true; } } });
      page.dispatchEvent(e);
      if (e.type === "change" && !stopped) onGive(el.value);
      return true;
    } };
    return { type(text: string) { el.value = text; el.dispatchEvent(new Event("input")); }, leave(changed = true) { if (changed) el.dispatchEvent(new Event("change")); el.dispatchEvent(new Event("focusout")); } };
  };
  return { typed, field, given };
}

describe("text typed in a field that still has the focus", () => {
  it("goes to its owner once, when it is asked for", () => {
    const { typed, field, given } = setUp();
    const comment = field();
    typed.commit();
    expect(given).toEqual([]);
    comment.type("words");
    typed.commit();
    typed.commit();
    expect(given).toEqual(["words"]);
    comment.type("words and more");
    typed.commit();
    expect(given).toEqual(["words", "words and more"]);
  });

  it("is not asked for again when the field gave it by itself, or when it was dropped", () => {
    const { typed, field, given } = setUp();
    const comment = field();
    comment.type("left the field");
    comment.leave();
    typed.commit();
    comment.type("of a library that is gone");
    typed.forget();
    typed.commit();
    comment.leave(); // as it is taken off the page
    expect(given).toEqual(["left the field"]);
  });

  it("does not come again from a field that is left after its text was asked for", () => {
    const { typed, field, given } = setUp();
    const comment = field(), title = field();
    comment.type("words");
    typed.commit();
    title.type("a name");
    title.leave();
    comment.leave();
    expect(given).toEqual(["words", "a name"]);
  });

  it("is given again when the author typed it back to what it was at first, for which a browser sends no `change`", () => {
    const { typed, field, given } = setUp();
    const comment = field();
    comment.type("Keep secret");
    typed.commit();
    comment.type("Keep");
    comment.leave(false);
    comment.type("Keep x"); comment.type("Keep");
    comment.leave(false); // nothing was given in this visit, so nothing is to be taken back
    expect(given).toEqual(["Keep secret", "Keep"]);
  });
});

describe("the cursor", () => {
  const moves: Record<string, (vs: ReturnType<typeof createViewState>) => void> = {
    "to another view": (vs) => { vs.view = "library"; },
    "to another exhibit": (vs) => { vs.currentSlug = "b"; },
    "to another item": (vs) => { vs.currentObjectId = "o2"; },
    "to another item on the rail": (vs) => vs.switchObject("o2"),
    "to another note": (vs) => { vs.selected = "n2"; },
    "out of the form": (vs) => { vs.editing = null; },
  };
  for (const [name, move] of Object.entries(moves)) it(`asks for the text before it moves ${name}, and only for a real move`, () => {
    const { typed, field } = setUp();
    const vs = createViewState({ exhibits: () => [], baseUrl: "/", initialSlug: "a", onObjectSwitch: () => {}, onLeave: typed.commit });
    vs.view = "editor"; vs.currentObjectId = "o1"; vs.selected = "n1"; vs.editing = "n1";
    const landed: unknown[] = [];
    const comment = field((text) => landed.push([text, vs.view, vs.currentSlug, vs.currentObjectId, vs.selected, vs.editing]));
    comment.type("words");
    move(vs);
    expect(landed).toEqual([["words", "editor", "a", "o1", "n1", "n1"]]);
    comment.type("next");
    move(vs);
    expect(landed).toHaveLength(1);
  });
});
