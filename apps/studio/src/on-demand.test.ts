import { describe, expect, it } from "vitest";
import { onDemand } from "./on-demand.js";

describe("onDemand", () => {
  it("loads at the first call, once, and passes arguments and results through", async () => {
    let loads = 0;
    const { calls, preload } = onDemand(async () => { loads++; return { add: async (a: number, b: number) => a + b }; });
    expect(loads).toBe(0);
    expect(await Promise.all([calls.add(1, 2), calls.add(3, 4)])).toEqual([3, 7]);
    preload();
    expect(loads).toBe(1);
  });

  it("gives the caller the failure of the load, and tries again at the next call", async () => {
    let online = false;
    const { calls, preload } = onDemand(async () => {
      if (!online) throw new Error("offline");
      return { add: async (a: number, b: number) => a + b };
    });
    preload();
    await expect(calls.add(1, 2)).rejects.toThrow("offline");
    online = true;
    expect(await calls.add(1, 2)).toBe(3);
  });

  it("counts the calls that run, from the load to the end, also one that fails", async () => {
    const running = { calls: 0 };
    let end!: () => void;
    const { calls } = onDemand(async () => ({ wait: () => new Promise<void>((r) => { end = r; }), fail: async () => { throw new Error("no"); } }), running);
    const waits = calls.wait(), fails = calls.fail();
    expect(running.calls).toBe(2);
    await expect(fails).rejects.toThrow("no");
    expect(running.calls).toBe(1);
    end();
    await waits;
    expect(running.calls).toBe(0);
  });
});
