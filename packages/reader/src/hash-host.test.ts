import { afterEach, describe, expect, it, vi } from "vitest";
import { hashHost } from "./hash-host.js";

/** A browser that has gone to `hash`. Its two events come later, one after the other, as in a real one. */
function page(hash: string) {
  const on = new EventTarget(), location = { hash };
  const go = (_: unknown, __: string, to: string | null) => { location.hash = to ?? ""; };
  vi.stubGlobal("window", on);
  vi.stubGlobal("location", location);
  vi.stubGlobal("history", { state: null, pushState: go, replaceState: go });
  return { location, fire: (type: "popstate" | "hashchange") => on.dispatchEvent(new Event(type)) };
}
afterEach(() => vi.unstubAllGlobals());

describe("the visitor goes back", () => {
  it("is heard before what is still on the screen can write its own address again", () => {
    const { location, fire } = page("#/a/o/1"), host = hashHost(), heard: string[] = [];
    host.listen(() => heard.push(host.read().hash));
    location.hash = "";
    fire("popstate");
    host.replace({ hash: "#/a/o/1", state: null }); // the exhibit has just finished loading
    fire("hashchange");
    expect(heard).toEqual([""]);
  });

  it("is heard once, and the reader's own steps are not", () => {
    const { location, fire } = page(""), host = hashHost(), heard: string[] = [];
    const stop = host.listen(() => heard.push(host.read().hash));
    host.push({ hash: "#/a", state: null });
    fire("popstate"); // a link to the place that is open already
    location.hash = "#/b";
    fire("popstate"); fire("hashchange");
    location.hash = "#/c";
    fire("hashchange");
    stop();
    location.hash = "#/d";
    fire("popstate");
    expect(heard).toEqual(["#/b", "#/c"]);
  });
});
