import { describe, expect, it } from "vitest";
import type { Section } from "@render/core";
import { createSectionEdits, itemForNewSection } from "./section-edits.js";
import type { ObjectMeta } from "./store.js";
import type { Act } from "./undo-line.svelte.js";

const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
const shows = (objectId: string, start?: string) => ({ id: `s-${objectId}`, title: "", objectId, ...(start ? { start } : {}) });

describe("the item that a new section shows", () => {
  it("is the first one that no section shows, wherever the section is added", () => {
    const written = [shows("a"), shows("b", "xywh=1,1,5,5")];
    expect(itemForNewSection([], undefined, items)).toBe("a");
    for (const above of [undefined, ...written]) expect(itemForNewSection(written, above, items)).toBe("c");
    expect(itemForNewSection([shows("c")], shows("c"), items)).toBe("a");
  });
  it("is the one above when every item is shown, and there is none without items", () => {
    const all = [shows("a"), shows("b"), shows("c")];
    expect(itemForNewSection(all, all[1], items)).toBe("b");
    expect(itemForNewSection(all, shows("removed"), items)).toBe("a");
    expect(itemForNewSection([], undefined, [])).toBeUndefined();
  });
});

/** Three sections, and what each act offers. */
function story() {
  let now: readonly Section[] = ["a", "b", "c"].map((id) => ({ id, title: id.toUpperCase(), objectId: "i1", prose: `Words of ${id}` }));
  const acts: { act: Act; how: string | undefined }[] = [];
  const objects = ["i1", "i2"].map((id) => ({ id, label: id, source: "" })) as unknown as ObjectMeta[];
  const edits = createSectionEdits({ sections: () => now, objects: () => objects, write: (s) => { now = s; }, offerUndo: (act, how) => acts.push({ act, how }), show: () => {} });
  return { edits, acts, now: () => JSON.parse(JSON.stringify(now)) as Section[], ids: () => now.map((s) => s.id).join("") };
}

describe("each act on the sections is one step, which goes back and comes again", () => {
  const all: Record<string, [string, (e: ReturnType<typeof story>["edits"]) => void]> = {
    move: ["Moved section “C” to place 2 of 3.", (e) => e.reorder(["a", "c", "b"], "c")],
    add: ["Added section 2.", (e) => e.add(1, { id: "new" })],
    remove: ["Removed section “B”.", (e) => e.remove("b")],
    title: ["Changed the title of section “B”.", (e) => e.update("b", { title: "Other" })],
    text: ["Changed the text of section “B”.", (e) => e.update("b", { prose: "Other" })],
    view: ["Changed what section “B” shows.", (e) => e.update("b", { start: "xywh=1,1,5,5" })],
    item: ["Changed what section “B” shows.", (e) => e.showWhole("b", "i2")],
  };
  it.each(Object.entries(all))("%s", (_name, [message, run]) => {
    const { edits, acts, now } = story(), before = now();
    run(edits);
    const after = now(), [{ act }] = acts as [typeof acts[0]];
    expect(acts).toHaveLength(1);
    expect(after).not.toEqual(before);
    expect(act.message()).toBe(message);
    void act.undo();
    expect(now()).toEqual(before);
    expect(act.message()).toBeNull();
    act.redo!();
    expect(now()).toEqual(after);
    expect(act.message()).toBe(message);
  });
  it("takes back only what nobody changed since", () => {
    const { edits, acts, now } = story();
    edits.update("b", { prose: "Mine" });
    edits.update("b", { prose: "Later" });
    expect(acts[0]!.act.message()).toBeNull();
    void acts[0]!.act.undo();
    expect(now()[1]!.prose).toBe("Later");
  });
  it("is no step when nothing changes", () => {
    const { edits, acts } = story();
    edits.update("b", { title: "B" });
    edits.reorder(["a", "b", "c"], "b");
    edits.showWhole("b", "i1");
    expect(acts).toEqual([]);
  });
});
