import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

// The page of two-readers.spec.ts, built beside the app so that the same preview server gives it. No deploy
// runs this: only the Playwright config does.
export default defineConfig({
  root: import.meta.dirname,
  base: "/viewer/two-readers/",
  plugins: [svelte({ configFile: false, compilerOptions: { css: "injected" } })],
  build: { outDir: "../../dist/two-readers", emptyOutDir: true },
});
