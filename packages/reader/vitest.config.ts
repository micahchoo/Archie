import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// The svelte plugin compiles the runes in `.svelte.ts` files. Without it `$state` reaches a test as a plain call.
export default defineConfig({
  plugins: [svelte()],
  test: { environment: "node" },
});
