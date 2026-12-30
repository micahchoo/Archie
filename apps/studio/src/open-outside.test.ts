import { afterEach, expect, it, vi } from "vitest";
import capability from "../../../src-tauri/capabilities/default.json" with { type: "json" };

const opener = vi.hoisted(() => ({ openUrl: vi.fn(async (_url: string) => {}) }));
vi.mock("@tauri-apps/plugin-opener", () => opener);
import { GUIDE, openOrSay } from "./open-outside.js";

afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });
const windowWith = (more: object) => { const w = { open: vi.fn(), alert: vi.fn(), ...more }; vi.stubGlobal("window", w); return w; };

it("opens a new tab in a browser", async () => {
  const w = windowWith({});
  await openOrSay(GUIDE);
  expect(w.open).toHaveBeenCalledWith(GUIDE, "_blank", "noopener");
  expect(opener.openUrl).not.toHaveBeenCalled();
});

it("opens the person's browser from the desktop app, which may open that address", async () => {
  const w = windowWith({ __TAURI_INTERNALS__: {} });
  await openOrSay(GUIDE);
  expect(opener.openUrl).toHaveBeenCalledWith(GUIDE);
  expect(w.open).not.toHaveBeenCalled();
  const allowed = (capability.permissions as (string | { identifier: string; allow?: { url?: string }[] })[])
    .flatMap((p) => (typeof p === "object" && p.identifier === "opener:allow-open-url" ? p.allow ?? [] : [])).map((a) => a.url!);
  expect(allowed.some((url) => GUIDE.startsWith(url.replace("**", "")))).toBe(true);
});

it("says the address when the browser does not open", async () => {
  const w = windowWith({ __TAURI_INTERNALS__: {} });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  opener.openUrl.mockRejectedValueOnce(new Error("no browser"));
  await openOrSay(GUIDE);
  expect(w.alert).toHaveBeenCalledWith(expect.stringContaining(GUIDE));
});
