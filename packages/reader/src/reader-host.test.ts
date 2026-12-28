import { describe, expect, it, vi } from "vitest";
import { exhibitPlace } from "./exhibit-place.js";
import { memoryHost } from "./memory-host.js";

const memory = (start = "#/a") => memoryHost(start, () => {}, "https://archie.example/viewer/");

describe("a reader in someone's page keeps its own places", () => {
  it("goes back to the place before, as it was left, and says so once", async () => {
    const host = memory();
    const moved = vi.fn();
    host.listen(moved);
    host.replace({ hash: "#/a", state: { grid: { query: "leaf" } } });
    host.push({ hash: "#/a/o/1", state: null });
    host.replace({ hash: "#/a/a/2", state: null });
    expect(moved).not.toHaveBeenCalled(); // the reader did these itself
    host.back();
    await Promise.resolve();
    expect(moved).toHaveBeenCalledOnce();
    expect(host.read()).toEqual({ hash: "#/a", state: { grid: { query: "leaf" } } });
  });

  it("has nowhere to go back to from its first place", async () => {
    const host = memory();
    const moved = vi.fn();
    host.listen(moved);
    host.back();
    await Promise.resolve();
    expect(moved).not.toHaveBeenCalled();
    expect(host.read().hash).toBe("#/a");
  });

  it("stops telling a reader that has left", async () => {
    const host = memory();
    const moved = vi.fn();
    host.listen(moved)();
    host.push({ hash: "#/b", state: null });
    host.back();
    await Promise.resolve();
    expect(moved).not.toHaveBeenCalled();
  });

  it("gives a link that opens the place at the address of the viewer it was given", () => {
    expect(memory("#/a/o/1?src=https%3A%2F%2Fx.org%2Flib").link()).toBe("https://archie.example/viewer/#/a/o/1?src=https%3A%2F%2Fx.org%2Flib");
  });
});

describe("an exhibit's place", () => {
  it("is read from the reader's own host, so two grids do not mix", () => {
    const one = exhibitPlace(memory()), other = exhibitPlace(memory());
    one.keepGrid({ query: "leaf" });
    other.keepGrid({ query: "root" });
    one.addItemEntry("items", "leaf");
    expect(one.itemFrom()).toBe("leaf");
    expect(other.itemFrom()).toBeUndefined();
    expect(other.gridHere()).toEqual({ query: "root" });
  });
});
