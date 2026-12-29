// A film that is added on the desktop, down to the disk and the call of the native side.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { TauriFilesystem } from "@render/core";

const h = vi.hoisted(() => ({ root: "", invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("./tauri-fs.js", async (original) => {
  const { diskBridge } = await import("./fake-tauri-disk.js");
  return { ...(await original<typeof import("./tauri-fs.js")>()), isTauri: () => true, defaultLibraryRoot: async () => h.root, makeTauriFilesystem: async (root: string) => new TauriFilesystem(diskBridge(), root) };
});

import { makeCtx } from "./fake-ingest-context.js";
import { createIngestFlows } from "./ingest-flows.js";

h.root = mkdtempSync(join(tmpdir(), "archie-film é#% -"));
afterAll(() => { rmSync(h.root, { recursive: true }); vi.unstubAllGlobals(); });

let canvases = 0;
/** A player that knows the length and the size of the film, and never shows a frame. */
class Player extends EventTarget {
  duration = 12; videoWidth = 1280; videoHeight = 720; currentTime = 0;
  set src(_: string) { queueMicrotask(() => this.dispatchEvent(new Event("loadedmetadata"))); }
  removeAttribute() {}
  load() {}
}
beforeEach(() => {
  canvases = 0;
  h.invoke.mockReset();
  vi.stubGlobal("window", { __TAURI_INTERNALS__: {} });
  vi.stubGlobal("navigator", { platform: "Linux x86_64" });
  vi.stubGlobal("document", { hidden: false, createElement: (tag: string) => { if (tag === "canvas") canvases++; return new Player(); } });
});

async function add() {
  const { ctx, exhibits, switchTo } = makeCtx();
  exhibits.push({ id: "ex-a", slug: "a", title: "A", objects: [] });
  switchTo("a");
  await createIngestFlows(ctx).addFiles([new File(["the film"], "my film.mp4", { type: "video/mp4" })]);
  return exhibits[0]!.objects.at(-1)!;
}

it("takes the poster from the stored film, and not from a canvas", async () => {
  let held = "";
  h.invoke.mockImplementation(async (_: string, { path }: { path: string }) => { held = readFileSync(path, "utf8"); return new TextEncoder().encode("a jpeg").buffer; });
  const film = await add();
  expect(h.invoke.mock.calls.map(([command, { seconds, height }]) => [command, seconds, height])).toEqual([["film_poster", 1, 720]]);
  expect(held).toBe("the film");
  expect(film).toMatchObject({ duration: 12, width: 1280, height: 720 });
  const thumb = readdirSync(h.root, { recursive: true, withFileTypes: true }).find((e) => e.isFile() && e.parentPath.endsWith("assets-thumb"))!;
  expect(film.thumbnail).toContain(thumb.name);
  expect(readFileSync(join(thumb.parentPath, thumb.name), "utf8")).toBe("a jpeg");
  expect(canvases).toBe(0);
});

it("has no poster when that fails, and the film is added", async () => {
  h.invoke.mockRejectedValue({ kind: "no-picture" });
  const film = await add();
  expect(film).toMatchObject({ duration: 12, width: 1280, height: 720 });
  expect(film.thumbnail).toBeUndefined();
  expect(h.invoke).toHaveBeenCalledOnce();
  expect(canvases).toBe(0);
});

it.each(["MacIntel", "Win32"])("on %s leaves the poster to the canvas", async (platform) => {
  vi.stubGlobal("navigator", { platform });
  vi.stubGlobal("document", { hidden: true, createElement: (tag: string) => {
    if (tag === "canvas") { canvases++; return { getContext: () => null }; }
    const player = new Player();
    Object.defineProperty(player, "currentTime", { get: () => 0, set: () => queueMicrotask(() => player.dispatchEvent(new Event("seeked"))) });
    return player;
  } });
  await add();
  expect(canvases).toBe(1);
  expect(h.invoke).not.toHaveBeenCalled();
});
