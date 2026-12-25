import { describe, it, expect, beforeEach, vi } from "vitest";
import { hintSeen, markHintSeen } from "./canvas-first-use.js";
import { stubLocalStorage } from "./stub-local-storage.js";

const store = stubLocalStorage();

beforeEach(() => store.clear());

describe("canvas-first-use — hint flag", () => {
  it("defaults to not-seen", () => {
    expect(hintSeen()).toBe(false);
  });

  it("marks seen and stays seen (metadata write, not a toggle)", () => {
    markHintSeen();
    expect(hintSeen()).toBe(true);
    expect(store.get("archie.canvasHintSeen.v1")).toBe("1");
    markHintSeen(); // idempotent — a second mark doesn't unset anything
    expect(hintSeen()).toBe(true);
  });
});

describe("canvas-first-use — private-mode tolerance", () => {
  it("read/write never throw when localStorage itself throws", () => {
    vi.stubGlobal("localStorage", {
      getItem: () => { throw new Error("SecurityError"); },
      setItem: () => { throw new Error("SecurityError"); },
      removeItem: () => { throw new Error("SecurityError"); },
    });
    expect(() => hintSeen()).not.toThrow();
    expect(hintSeen()).toBe(false); // treated as never-seen — cue simply re-shows, harmless
    expect(() => markHintSeen()).not.toThrow();
  });
});
