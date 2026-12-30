import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMomentEnd } from "./moment-end.js";

/** A player that tells its time when the test says so, as a browser does a few times in a second. */
function setUp() {
  const player = { currentTime: 0, paused: true, playbackRate: 1, pause: vi.fn(() => { player.paused = true; }) };
  const moment = createMomentEnd(() => player);
  const playTo = (t: number) => { player.paused = false; player.currentTime = t; moment.tick(); };
  return { player, moment, playTo };
}

describe("a moment that ends", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("starts where it starts, and pauses once at its end: Play goes on from there", () => {
    const { player, moment, playTo } = setUp();
    moment.goTo(10, 20);
    expect(player.currentTime).toBe(10);
    moment.seeking(); // the browser's own event about it
    playTo(15);
    expect(player.paused).toBe(false);
    playTo(20.1);
    expect(player.paused).toBe(true);
    playTo(25);
    expect(player.paused).toBe(false);
  });

  it("ends in time between two words of the player about its place", () => {
    const { player, moment, playTo } = setUp();
    moment.goTo(10, 20);
    playTo(19.8);
    player.currentTime = 20;
    vi.advanceTimersByTime(210);
    expect(player.paused).toBe(true);
  });

  it("has no end for a person who went somewhere else, or when it is one point", () => {
    const { player, moment, playTo } = setUp();
    moment.goTo(10, 20);
    player.currentTime = 40;
    moment.seeking();
    playTo(41);
    moment.goTo(10);
    playTo(50);
    moment.goTo(10, 10);
    playTo(50);
    moment.goTo(10, 20);
    moment.forget();
    playTo(50);
    expect(player.pause).not.toHaveBeenCalled();
  });
});
