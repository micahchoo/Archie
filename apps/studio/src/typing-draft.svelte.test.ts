// When the words of a field go to the file, and when they leave it. The store is real, over memory. A real page and
// a real crash: e2e/typed-text-crash.spec.ts.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { forgetLibraryForTests, openedLibrary } from "./open-library.js";
import { hasParkedNotes, parkNotes, unparkNotes } from "./parked-notes.js";
import { enqueueSave, forgetFailedSaves, resetSaveQueueForTests, saveStatus, setWriterGate } from "./save-queue.svelte.js";
import { stubLocalStorage } from "./stub-local-storage.js";
import { stubOpfs } from "./stub-opfs.js";
import { createTypedText } from "./typed-text.js";
import { typing } from "./typing-draft.svelte.js";
import type { DraftDeps } from "./typing-keep.js";

const FILE = "archie-demo-project/typing.json";
let opfs: ReturnType<typeof stubOpfs>;
beforeEach(() => { vi.useFakeTimers(); opfs = stubOpfs(); stubLocalStorage(); forgetLibraryForTests(); });
afterEach(async () => { page.typed.forget(); await vi.advanceTimersByTimeAsync(1000); resetSaveQueueForTests(); vi.useRealTimers(); vi.unstubAllGlobals(); });

let page: Awaited<ReturnType<typeof setUp>>;
async function setUp(loaded = true) {
  const target = new EventTarget(), state = { stored: true, library: {} };
  const exhibit = { slug: "a", objects: [{ id: "o1" }] };
  const typed = createTypedText(target, { exhibit: () => exhibit, item: () => "o1", library: () => state.library, stored: () => state.stored } as unknown as DraftDeps);
  if (loaded) await import("./typing-keep.js"); // it loads after the start
  const doc = { activeElement: null as unknown };
  /** Node's EventTarget has no tree, so the field hands its events to the page first, as capture does. */
  const field = (draft: string | undefined, value = "", onInput = () => {}) => {
    const send = (type: string) => { const e = new Event(type); Object.defineProperty(e, "target", { value: el }); target.dispatchEvent(e); return true; };
    const el = { value, dataset: draft === undefined ? {} : { draft }, isConnected: true, ownerDocument: doc, dispatchEvent: (e: Event) => send(e.type) };
    return { el, send, type(more: string) { if (doc.activeElement !== el) { doc.activeElement = el; send("focusin"); } send("beforeinput"); el.value += more; send("input"); onInput(); }, leave: () => send("change"), blur() { doc.activeElement = null; send("focusout"); } };
  };
  return { typed, field, state };
}
const file = () => { const text = opfs.text(FILE); return text === undefined ? null : JSON.parse(text) as { text: string; over: string[]; field: string }[]; };
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);

it("the words are in the file half a second after the last key, and every two seconds while the person types", async () => {
  page = await setUp();
  const comment = page.field("note n1 comment", "Old");
  comment.type(" a");
  await pass(499);
  expect([file(), typing.words]).toEqual([null, "waiting"]);
  await pass(2);
  expect(file()).toEqual([{ slug: "a", item: "o1", field: "note n1 comment", over: ["Old"], text: "Old a", at: expect.any(Number) }]);
  expect(typing.words).toBe("kept");
  for (let i = 0; i < 21; i++) { comment.type("b"); await pass(100); }
  expect(file()![0]!.text).toBe(`Old a${"b".repeat(20)}`);
  expect(typing.words).toBe("waiting");
});

it("the file goes only when the field was left and the store has the edit", async () => {
  page = await setUp();
  const comment = page.field("note n1 comment");
  comment.type("words");
  await pass(600);
  page.state.stored = false;
  comment.leave();
  await pass(5000);
  expect(file()![0]!.text).toBe("words");
  parkNotes("a", [{ rev: "r1", logicalId: "n1" }] as never);
  page.state.stored = true;
  await pass(5000);
  expect([file()?.length, hasParkedNotes("a")]).toEqual([1, true]);
  unparkNotes("a");
  await pass(600);
  expect([file(), typing.words]).toEqual([null, null]);
});

it("the words of a field that was left at once are in the file, and those of the next field do not take their place", async () => {
  page = await setUp();
  const comment = page.field("note n1 comment"), tags = page.field("note n1 tags");
  page.state.stored = false;
  comment.type("words");
  comment.leave();
  await pass(10);
  expect(file()!.map((d) => d.text)).toEqual(["words"]);
  tags.type("red");
  await pass(600);
  expect(file()!.map((d) => d.text)).toEqual(["words", "red"]);
  page.state.stored = true;
  await pass(600);
  expect(file()!.map((d) => d.text)).toEqual(["red"]);
});

it("words typed on after a save was asked for know both texts that can be stored", async () => {
  page = await setUp();
  const comment = page.field("note n1 comment", "A");
  comment.type("B");
  await pass(600);
  page.state.stored = false;
  page.typed.commit();
  comment.type("C");
  await pass(600);
  expect(file()).toMatchObject([{ over: ["A", "AB"], text: "ABC" }]);
  page.state.stored = true;
  await pass(2500);
  comment.type("D");
  await pass(600);
  expect(file()).toMatchObject([{ over: ["AB"], text: "ABCD" }]);
});

it("half of a composition is never in the file", async () => {
  page = await setUp();
  const comment = page.field("note n1 comment");
  comment.type("漢字");
  comment.send("compositionstart");
  comment.type("か");
  await pass(5000);
  expect(file()).toBeNull();
  comment.el.value = "漢字書";
  comment.send("compositionend");
  await pass(600);
  expect(file()![0]!.text).toBe("漢字書");
});

it("a write that waited while another library was opened does not land in it", async () => {
  page = await setUp();
  const comment = page.field("note n1 comment");
  let open!: () => void;
  void enqueueSave("typing", "x", () => new Promise<void>((done) => { open = done; })); // the change-over holds the queue
  comment.type("old library");
  await pass(600);
  page.typed.forget();
  opfs.put("archie-demo-project/lib-new/library.json", "{}");
  opfs.put("archie-demo-project/id-scheme.json", `{"idScheme":3,"store":"lib-new"}`);
  openedLibrary("lib-new");
  open();
  await pass(5000);
  expect([opfs.text("archie-demo-project/lib-new/typing.json"), saveStatus.error, typing.words]).toEqual([undefined, null, null]);
});

it("a tab that may not write leaves the file to the one that may", async () => {
  page = await setUp();
  const comment = page.field("note n1 comment");
  comment.type("words");
  await pass(600);
  const before = opfs.dump();
  setWriterGate(() => false);
  comment.type(" more");
  comment.leave();
  await pass(5000);
  expect(opfs.dump()).toBe(before);
});

it("a field whose words are not kept is said to be so, but not one that gives its text at each key", async () => {
  page = await setUp();
  const time = page.field(undefined), title = page.field(undefined, "", () => { page.state.library = {}; });
  time.type("1:3");
  await pass(1);
  expect(typing.words).toBe("unkept");
  time.leave();
  await pass(1);
  expect(typing.words).toBeNull();
  title.type("A title");
  await pass(1);
  expect(typing.words).toBeNull();
  time.type("0");
  await pass(1);
  time.el.isConnected = false; // its dialog was closed
  await pass(600);
  expect([typing.words, file()]).toEqual([null, null]);
});

it("a full disk is told of only until the words are in the store, or their exhibit is gone", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  page = await setUp();
  const comment = page.field("note n1 comment");
  opfs.full(true);
  comment.type("words");
  await pass(600);
  expect(saveStatus.unstored).not.toBeNull();
  void enqueueSave("ann:a", "The notes", async () => { throw new Error("no space left"); });
  comment.leave();
  await pass(1000);
  opfs.full(false);
  await pass(1000);
  expect(saveStatus.unstored).not.toBeNull(); // the notes still wait
  forgetFailedSaves("a");
  await pass(1000);
  expect([saveStatus.unstored, file()]).toEqual([null, null]);
});

it("a field that is left with the text it had: nothing is waited for, but not when the person only looks at another window", async () => {
  page = await setUp();
  const name = page.field("item o1 label", "Item"), other = page.field(undefined);
  name.type("a");
  await pass(600);
  name.send("focusout"); // the window lost the focus, and the field did not
  await pass(600);
  expect([file()?.length, typing.words]).toEqual([1, "kept"]);
  name.el.value = "Item";
  name.send("input");
  name.blur(); // no `change`: the text is as it was
  await pass(600);
  expect([file(), typing.words]).toEqual([null, null]);
  other.type("a");
  await pass(1);
  other.blur();
  await pass(1);
  expect(typing.words).toBeNull();
});

it("words typed before the listener is here are not called saved, and are kept once it is", async () => {
  page = await setUp(false);
  const comment = page.field("note n1 comment", "Old");
  comment.type(" a");
  expect(typing.words).toBe("unkept");
  await vi.dynamicImportSettled();
  await pass(600);
  expect(typing.words).toBe("kept");
  expect(file()).toMatchObject([{ over: ["Old"], text: "Old a" }]);
});

it("a field that is taken away while Svelte draws: no state changes until that is done", async () => {
  page = await setUp();
  const comment = page.field("note n1 comment");
  comment.type("words");
  const read = $derived.by(() => { comment.leave(); return 1; }); // Svelte refuses a change of state in here
  expect(read).toBe(1);
  await pass(10);
  expect(file()).toMatchObject([{ text: "words" }]);
});

it("the last text of a field that was left is noted at once, until newer words are typed in it or the store has it", async () => {
  page = await setUp();
  const noted = () => (JSON.parse(localStorage.getItem("archie.typed") ?? "[]") as { text: string }[]).map((d) => d.text);
  const comment = page.field("note n1 comment");
  page.state.stored = false;
  comment.type("wiht");
  await pass(600);
  comment.el.value = "with";
  comment.send("input");
  comment.leave();
  expect([file()![0]!.text, noted()]).toEqual(["wiht", ["with"]]); // a page that closes now has written this much
  comment.type(" it");
  await pass(600);
  expect([file()![0]!.text, noted()]).toEqual(["with it", []]);
  comment.leave();
  expect(noted()).toEqual(["with it"]);
  page.state.stored = true;
  await pass(600);
  expect([file(), noted()]).toEqual([null, []]);
});

it("after Undo and Redo the file has what the field has then, until the store has it too", async () => {
  page = await setUp();
  const noted = () => (JSON.parse(localStorage.getItem("archie.typed") ?? "[]") as { text: string }[]).map((d) => d.text);
  const comment = page.field("note n1 comment", "One"), other = page.field("section s1 prose o1", "Text");
  page.state.stored = false;
  other.type(" more");
  other.leave();
  comment.type(" wrong");
  comment.leave();
  await pass(10);
  const follow = (now: string | null) => page.typed.follow((field) => (field.startsWith("note") ? now : undefined));
  const seen = async (now: string | null) => { follow(now); const at = noted(); await pass(10); return [at, file()!.map((d) => d.text)]; };
  expect(await seen("One")).toEqual([["Text more", "One"], ["Text more", "One"]]);
  expect(file()![1]!.over).toEqual(["One", "One wrong"]); // the store can have either
  expect(await seen("One wrong")).toEqual([["Text more", "One wrong"], ["Text more", "One wrong"]]);
  expect(await seen(null)).toEqual([["Text more"], ["Text more"]]); // the note itself is taken back
  expect(await seen("One wrong")).toEqual([["Text more", "One wrong"], ["Text more", "One wrong"]]);
  await seen("One");
  comment.type(" wrong"); // the same words again, and not left
  await pass(600);
  expect(file()![1]!.text).toBe(comment.el.value);
  follow("One"); // an Undo elsewhere takes nothing from a field in use
  await pass(10);
  expect(file()![1]!.text).toBe(comment.el.value);
  comment.leave();
  page.state.stored = true;
  await pass(600);
  expect([file(), noted()]).toEqual([null, []]);
});

it("the file and the note of a left field tell which is newer, also when the clock was set back", async () => {
  page = await setUp();
  const at = (): number => JSON.parse(localStorage.getItem("archie.typed")!)[0].at, inFile = () => (file() as unknown as { at: number }[])[0]!.at;
  const comment = page.field("note n1 comment");
  page.state.stored = false;
  comment.type("one");
  await pass(600);
  comment.leave();
  const first = at();
  expect(first).toBeGreaterThan(inFile());
  vi.setSystemTime(Date.now() - 3_600_000);
  comment.type(" two");
  await pass(600);
  expect(inFile()).toBeGreaterThan(first);
});

it("words typed on after a save, all before the listener is here, are typed over what was saved", async () => {
  page = await setUp(false);
  const comment = page.field("note n1 comment", "Old");
  comment.type(" a");
  page.typed.commit();
  comment.type(" b");
  await vi.dynamicImportSettled();
  await pass(600);
  expect(file()).toMatchObject([{ over: ["Old a"], text: "Old a b" }]);
});

// The last one: the modules that are loaded after it are not those of the tests above.
it("a listener that never loads: the status is true at each key, and after the field", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.resetModules();
  vi.doMock("./typing-keep.js", () => { throw new Error("gone"); });
  const { createTypedText } = await import("./typed-text.js"), { typing } = await import("./typing-draft.svelte.js");
  const target = new EventTarget();
  createTypedText(target, {} as DraftDeps);
  await vi.dynamicImportSettled();
  for (const end of ["change", "focusout"]) {
    target.dispatchEvent(new Event("input"));
    expect(typing.words).toBe("unkept");
    target.dispatchEvent(new Event(end));
    expect(typing.words).toBeNull();
  }
  vi.doUnmock("./typing-keep.js");
});
