import { describe, it, expect, vi, afterEach } from "vitest";
import { storageQuota, refreshQuota, formatBytes } from "./storage-quota.svelte.js";

// The store is module-level rune state shared across tests — put it back to a known shape after each.
afterEach(async () => {
  vi.unstubAllGlobals(); // also removes any stubbed `window` (the Tauri-marker case below)
  await refreshQuota(); // navigator restored → usage returns to whatever the real env reports (null here)
});

function stubEstimate(usage: number | undefined): void {
  vi.stubGlobal("navigator", {
    storage: { estimate: async () => (usage === undefined ? {} : { usage, quota: usage + 10 * 1024 ** 3 }) },
  });
}

describe("usage", () => {
  it("is null when there is no estimate — never a fabricated zero", async () => {
    stubEstimate(undefined);
    await refreshQuota();
    expect(storageQuota.usage).toBeNull();
  });

  it("is null on the desktop: the library there is a real folder, which estimate() does not count", async () => {
    stubEstimate(5 * 1024 ** 3);
    vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
    await refreshQuota();
    expect(storageQuota.usage).toBeNull();
  });
});

describe("formatBytes", () => {
  it("keeps one decimal under 10 units and drops it above", () => {
    expect(formatBytes(9.3 * 1024 ** 3)).toBe("9.3 GB");
    expect(formatBytes(47 * 1024 ** 3)).toBe("47 GB");
    expect(formatBytes(1.5 * 1024 ** 2)).toBe("1.5 MB");
  });

  it("steps down through MB, KB, and B", () => {
    expect(formatBytes(512 * 1024 ** 2)).toBe("512 MB");
    expect(formatBytes(4 * 1024)).toBe("4 KB");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(0)).toBe("0 B");
  });
});
