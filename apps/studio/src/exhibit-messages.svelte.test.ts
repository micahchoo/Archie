import { expect, it } from "vitest";
import { createExhibitMessages } from "./exhibit-messages.svelte.js";

const lost = { message: "“torn.jpg” isn't a readable image.", ok: false };
const added = { message: "Added 2 files.", ok: true };
function setup() {
  let at: string | null = "a";
  const messages = createExhibitMessages(() => at);
  return { messages, go: (to: string | null) => { messages.goOn(); at = to; } };
}

it("a problem stays in its exhibit, and a success leaves when the author goes on", () => {
  const { messages, go } = setup();
  messages.say("a", lost);
  go("b");
  expect(messages.of("b")).toBeNull();
  expect(messages.elsewhere).toEqual([]);
  messages.say("b", added);
  go("a");
  expect(messages.of("b")).toBeNull();
  expect(messages.of("a")).toEqual({ kind: "done", ...lost });
});

it("a success that the author has to know stays until they close it", () => {
  const { messages, go } = setup();
  const changed = { message: "You had changed index.html.", ok: true, stays: true };
  messages.say("", changed);
  go(null);
  go("a");
  expect(messages.elsewhere).toEqual([{ slug: "", message: changed.message, ok: true }]);
  messages.say("", added);
  expect(messages.elsewhere[0]?.message).toBe(`${changed.message} ${added.message}`);
  go("b");
  expect(messages.elsewhere[0]?.message).toBe(changed.message);
  messages.dismiss("");
  expect(messages.elsewhere).toEqual([]);
});

it("a result that comes while the author is elsewhere is said there until they open its exhibit", () => {
  const { messages, go } = setup();
  const run = messages.begin("a");
  go("b");
  run.say(lost);
  expect(messages.elsewhere).toEqual([]); // it has not ended
  run.end();
  expect(messages.elsewhere).toEqual([{ slug: "a", ...lost }]);
  go(null);
  expect(messages.elsewhere).toHaveLength(1); // nobody has acted on it
  go("a");
  expect(messages.elsewhere).toEqual([]);
  expect(messages.of("a")).toMatchObject(lost);
  go("b");
  expect(messages.elsewhere).toEqual([]);
});

it("of two imports at once, the end of the second does not hide what the first one lost", () => {
  const { messages } = setup();
  const first = messages.begin("a"), second = messages.begin("a");
  first.say(lost);
  first.end();
  expect(messages.of("a")).toEqual({ kind: "preparing" });
  second.say(added);
  second.end();
  expect(messages.of("a")).toEqual({ kind: "done", ok: false, message: `${lost.message} ${added.message}` });
  messages.begin("a").end();
  expect(messages.of("a")).toBeNull();
});

it("an import that outlives its exhibit says nothing in a new one of the same name", () => {
  const { messages } = setup();
  const run = messages.begin("a");
  messages.forget("a");
  run.tick({ name: "x.jpg", index: 1, total: 2 });
  run.say(lost);
  run.end();
  expect(messages.of("a")).toBeNull();
});

it("a refusal leaves for good when its reason has gone", () => {
  const { messages } = setup();
  let conflict = true;
  messages.say("a", { ...lost, stands: () => conflict });
  messages.dropSettled();
  expect(messages.of("a")).not.toBeNull();
  conflict = false;
  messages.dropSettled();
  conflict = true;
  expect(messages.of("a")).toBeNull();
});
