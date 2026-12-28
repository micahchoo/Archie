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

  it("gives the caller the failure of the load", async () => {
    const { calls, preload } = onDemand<{ add: () => Promise<number> }>(async () => { throw new Error("offline"); });
    preload();
    await expect(calls.add()).rejects.toThrow("offline");
  });
});
