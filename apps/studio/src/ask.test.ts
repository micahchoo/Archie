import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { ask } from "./ask.js";

const native = vi.hoisted(() => ({ asked: [] as string[], answer: false, isDesktop: false }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ confirm: async (text: string) => { native.asked.push(text); return native.answer; } }));
vi.mock("./tauri-fs.js", () => ({ isTauri: () => native.isDesktop }));
afterEach(() => { vi.unstubAllGlobals(); native.asked = []; native.isDesktop = false; });

it("the browser asks with its own window", async () => {
  vi.stubGlobal("window", { confirm: () => false });
  expect(await ask("Go on?")).toBe(false);
  expect(native.asked).toEqual([]);
});

it("the desktop app asks through its plugin, and never with the window's own function", async () => {
  native.isDesktop = true;
  // What tauri-plugin-dialog 2.7.1 puts there: it calls a command that the plugin does not have.
  vi.stubGlobal("window", { confirm: async () => { throw new Error("Command plugin:dialog|confirm not allowed by ACL"); } });
  for (const answer of [true, false]) { native.answer = answer; expect(await ask("Go on?")).toBe(answer); }
  expect(native.asked).toEqual(["Go on?", "Go on?"]);
});

it("nothing else in Studio asks with the window's own function", () => {
  const others = readdirSync(import.meta.dirname, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.(ts|svelte)$/.test(path) && !/\.test\.ts$|^ask\.ts$/.test(path))
    .filter((path) => /\bwindow\.(confirm|prompt)\(/.test(readFileSync(join(import.meta.dirname, path), "utf8")));
  expect(others).toEqual([]);
});
