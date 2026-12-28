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
async function setUp() {
  const target = new EventTarget(), state = { stored: true, library: {} };
  const exhibit = { slug: "a", objects: [{ id: "o1" }] };
  const typed = createTypedText(target, { exhibit: () => exhibit, item: () => "o1", library: () => state.library, stored: () => state.stored } as unknown as DraftDeps);
  await import("./typing-keep.js"); // it loads after the start
  /** Node's EventTarget has no tree, so the field hands its events to the page first, as capture does. */
  const field = (draft: string | undefined, value = "", onInput = () => {}) => {
    const send = (type: string) => { const e = new Event(type); Object.defineProperty(e, "target", { value: el }); target.dispatchEvent(e); return true; };
    const el = { value, dataset: draft === undefined ? {} : { draft }, isConnected: true, dispatchEvent: (e: Event) => send(e.type) };
    return { el, send, type(more: string) { send("beforeinput"); el.value += more; send("input"); onInput(); }, leave: () => send("change") };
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
  expect(file()).toEqual([{ slug: "a", item: "o1", field: "note n1 comment", over: ["Old"], text: "Old a" }]);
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
