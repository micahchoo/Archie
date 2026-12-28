import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import { readerFiles } from "./reader-files.js";

// Studio's unit tests. The svelte plugin compiles `$state` in `.svelte.ts` modules (e.g.
// library-meta.svelte.ts) so rune stores are testable headlessly. Node env, no DOM: the Svelte
// shell (App.svelte) is not mounted here, so a green run does not prove the app renders.
export default defineConfig({
  plugins: [readerFiles(), svelte()],
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    setupFiles: ["src/unit-test-setup.ts"],
  },
});
