// The history of a browser as the specification has it: `go` ends later, and `popstate` says where it ended.
import { beforeEach, expect, it, vi } from "vitest";
import { createBackSteps } from "./back-step.js";

interface Entry { url: string; state: unknown }
function browser(entries: Entry[] = [{ url: "#/start", state: null }]) {
  let at = entries.length - 1, onpop = () => {};
  const api = {
    get state() { return entries[at]!.state; },
    pushState(state: unknown, _: string, url: string) { entries.splice(++at, Infinity, { url, state }); },
    replaceState(state: unknown, _: string, url: string) { entries[at] = { url, state }; },
    go(n: number) { setTimeout(() => { const to = at + n; if (to >= 0 && to < entries.length) { at = to; onpop(); } }, 5); },
  };
  return { api, listen: (f: () => void) => { onpop = f; }, address: () => entries[at]!.url, urls: () => entries.map((e) => e.url), at: () => at };
}
const settled = () => new Promise((r) => setTimeout(r, 40));

let b: ReturnType<typeof browser>, open: string[], stays: Set<string>, went: string[], steps: ReturnType<typeof createBackSteps>;
function page(entries?: Entry[]) {
  b = browser(entries);
  open = []; stays = new Set(); went = [];
  steps = createBackSteps({ history: b.api, address: b.address, layers: () => open.length, closeTop: () => { if (!stays.has(open.at(-1)!)) { open.pop(); steps.changed(); } } });
  b.listen(() => { if (!steps.arrived()) went.push(b.address()); });
}
const show = (name: string) => { open.push(name); steps.changed(); };
const close = () => { open.pop(); steps.changed(); };
beforeEach(() => { page(); steps.commit("#/", "replace"); steps.commit("#/a", "push"); });

it("Back closes what lies on top, one at a time, and then leaves the page", async () => {
  show("window"); show("menu");
  b.api.go(-1); await settled();
  expect([open, b.address(), went]).toEqual([["window"], "#/a", []]);
  b.api.go(-1); await settled();
  expect([open, b.address(), went]).toEqual([[], "#/a", []]);
  b.api.go(-1); await settled();
  expect([b.address(), went]).toEqual(["#/", ["#/"]]);
});
it("a window that closes by itself moves nothing in the history, Back passes over its step, and Forward opens nothing", async () => {
  const go = vi.spyOn(b.api, "go");
  show("window"); close(); await settled();
  expect(go).not.toHaveBeenCalled(); // it would stop a reload
  b.api.go(-1); await settled();
  expect([b.address(), went]).toEqual(["#/", ["#/"]]);
  b.api.go(1); await settled();
  b.api.go(1); await settled();
  expect([b.address(), open, went]).toEqual(["#/a", [], ["#/", "#/a"]]);
  b.api.go(-1); await settled();
  expect([b.address(), went.at(-1)]).toEqual(["#/", "#/"]);
});
it("the next window takes over an empty step, and Back closes it", async () => {
  show("window"); show("menu"); close(); close(); await settled();
  show("other"); await settled();
  expect(b.urls()).toHaveLength(4);
  b.api.go(-1); await settled();
  expect([open, b.address(), went]).toEqual([[], "#/a", []]);
  b.api.go(-1); await settled();
  expect(went).toEqual(["#/"]);
});
it("a window that opens as another closes takes over its step", async () => {
  show("menu"); close(); show("window"); await settled();
  expect([b.at(), b.urls()]).toEqual([2, ["#/", "#/a", "#/a"]]);
});
it("a window that must stay is still there after Back, and the next Back asks it again", async () => {
  show("import"); stays.add("import");
  for (let n = 0; n < 2; n++) { b.api.go(-1); await settled(); }
  expect([open, b.address(), b.at(), went]).toEqual([["import"], "#/a", 2, []]);
  stays.clear();
  b.api.go(-1); await settled();
  expect([open, b.at(), went]).toEqual([[], 1, []]);
});
it.each(["before", "after"])("a window that leads to another page leaves no step behind, when it closes %s the page changes", async (when) => {
  show("window");
  if (when === "before") { close(); steps.commit("#/b", "push"); } else { steps.commit("#/b", "push"); close(); }
  await settled();
  expect([b.urls(), b.address()]).toEqual([["#/", "#/a", "#/b"], "#/b"]);
});
it("a page that changes while a window that stays gets its step again is not lost", async () => {
  show("import"); stays.add("import");
  b.api.go(-1);
  await new Promise((r) => setTimeout(r, 8)); // the browser is on its way to the step
  steps.commit("#/b", "push"); await settled();
  expect([b.address(), open]).toEqual(["#/b", ["import"]]);
});
it("the address that changed under an open window is the one after it", async () => {
  show("window"); steps.commit("#/a/s/2", "replace");
  b.api.go(-1); await settled();
  expect([b.address(), open, went]).toEqual(["#/a/s/2", [], []]);
});
it("a jump over a window, to another page, closes it", async () => {
  show("window");
  b.api.go(-2); await settled();
  expect([b.address(), open, went]).toEqual(["#/", [], ["#/"]]);
});
it("a page that starts again on the step of a window that is gone goes back to the page before", async () => {
  page([{ url: "#/", state: null }, { url: "#/a", state: { page: "p", step: 0 } }, { url: "#/a", state: { page: "p", step: 1 } }]);
  steps.commit("#/a", "replace"); await settled();
  b.api.go(-1); await settled();
  expect([b.at(), went]).toEqual([0, ["#/"]]);
});
it("Back over an empty step on the first page of the tab leaves a page that still works", async () => {
  page(); steps.commit("#/", "replace");
  show("window"); close();
  b.api.go(-1); await settled();
  steps.commit("#/a", "push"); await settled();
  expect([b.urls(), b.address()]).toEqual([["#/", "#/a"], "#/a"]);
});
it("Back over a typed address to the old step of a window goes on to its page", async () => {
  page([{ url: "#/a", state: { page: "p", step: 0 } }, { url: "#/a", state: { page: "p", step: 1 } }, { url: "#/b", state: null }]);
  steps.commit("#/b", "replace");
  b.api.go(-1); await settled();
  expect([b.at(), went]).toEqual([0, ["#/a"]]);
});
