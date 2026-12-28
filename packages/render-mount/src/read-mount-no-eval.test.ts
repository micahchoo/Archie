// P0-10 — SOURCE-LEVEL proof that the read-only entry carries NO eval-causing dep. The @annotorious/* + pixi
// graph is what forces `script-src 'unsafe-eval'` (.claude/rules/tauri-csp.md: PixiJS compiles WebGL shaders
// with new Function()). ADR-0019 drops that path read-only. This test walks the imports from read.ts, the entry
// of the Viewer and the embed, so a new module on the way is covered from its first day.
//
// The built apps are checked too: packages/archie-viewer/build.mjs --check for the embed,
// scripts/bundle-size.mjs --check for the Viewer, and apps/viewer/e2e/canvas-policy.spec.ts opens an image under
// a content policy without `unsafe-eval`.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

/** Extract the module specifiers from `import … from "x"`, `export … from "x"` and `import "x"`. */
function importSpecifiers(src: string): string[] {
  return [...src.matchAll(/^(?:import|export)\b(?!\s+type\b)[^;]*?\bfrom\s*["']([^"']+)["']|^import\s*["']([^"']+)["']/gm)].map((m) => m[1] ?? m[2]!);
}

/** Every package that the modules reachable from `entry` import, with the module that does. */
function packagesFrom(entry: string): Map<string, string> {
  const packages = new Map<string, string>();
  const seen = new Set<string>();
  const walk = (file: string): void => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const spec of importSpecifiers(readFileSync(join(here, file), "utf8"))) {
      if (spec.startsWith("./")) walk(spec.slice(2).replace(/\.js$/, ".ts"));
      else packages.set(spec, file);
    }
  };
  walk(entry);
  return packages;
}

describe("@render/mount/read cannot reach the drawing code (the no-unsafe-eval keystone)", () => {
  it("imports OpenSeadragon and @render/core, and nothing else", () => {
    expect([...packagesFrom("read.ts").keys()].sort()).toEqual(["@render/core", "openseadragon"]);
  });

  it("the walk does see the drawing code, from the entry that has it", () => {
    expect(packagesFrom("index.ts").get("@annotorious/openseadragon")).toBe("mount.ts");
  });
});
