// @vitest-environment happy-dom
import { flushSync } from "svelte";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import ScaleCue from "./ScaleCue.svelte";
import { hide, one, show } from "./mounted.js";

vi.mock("svelte", () => vi.importActual("../../node_modules/svelte/src/index-client.js"));
beforeEach(() => { vi.useFakeTimers(); });
afterEach(async () => { vi.useRealTimers(); await hide(); });

it("tells a screen reader how far in the picture is once, when a movement has ended", async () => {
  const props = $state({ ratio: 1, onin: () => {}, onout: () => {} });
  show(ScaleCue, props);
  const told: string[] = [];
  const live = one("[aria-live], [role=status]");
  const watch = new MutationObserver(() => told.push(live.textContent!));
  watch.observe(live, { childList: true, characterData: true, subtree: true });
  await vi.advanceTimersByTimeAsync(1000);
  expect(told).toEqual([]); // how a picture opens is no news
  for (const ratio of [1.1, 1.2, 1.3, 1.4]) { props.ratio = ratio; flushSync(); await vi.advanceTimersByTimeAsync(50); }
  expect(one(".scale-cue").textContent).toBe("Zoom 1.4×"); // who sees it, sees each step
  await vi.advanceTimersByTimeAsync(1000);
  expect(told).toEqual(["Zoom 1.4×"]);
  watch.disconnect();
});

it("names what a map shows", () => {
  show(ScaleCue, { ratio: 8369.5, map: true, onin: () => {}, onout: () => {} });
  expect(one(".scale-cue").textContent).toBe("Zoom: district");
});
