# Testing

Run `pnpm typecheck`, `pnpm test` and `pnpm build` for every change. Then pick the check that exercises what you changed.

| Change | Check |
| --- | --- |
| A `.svelte` script | `pnpm --filter @archie/studio run check`, or the viewer's `check:svelte`. `tsc` does not read `.svelte` script bodies. |
| A `.ts` file in Studio | `pnpm typecheck`. `svelte-check` relaxes `exactOptionalPropertyTypes`. |
| Clicks in the embed | `recipes/smoke.mjs` in real Chromium. A synthetic `.click()` passes even when the viewer overlay swallows a real click. |
| Embed bundle size | `packages/archie-viewer/build.mjs --check`. Read `eagerGzKB`, not only the totals. |
| Navigation and hit-testing | `apps/studio/e2e` and `apps/viewer/e2e` (CI jobs `e2e-studio` and `e2e-viewer`). |
| Publish output | `node scripts/export-fidelity.mjs` (CI job `export-fidelity`). |
| Publish speed | `scripts/perf/publishrun.mjs`, end to end. A benchmark of one step can mislead by 10x. |
| Reader payload | `scripts/perf/readerrun.mjs --check` against `reader-budget.json`. |
| Worker startup | `scripts/perf/worker-smoke.mjs`. Both worker pools fall back to serial work without an error. |
| Desktop filesystem | `fs/conformance.ts` and `tauri.test.ts`. See also [desktop development](../src-tauri/README.md). |
| Scale (about 70 objects) | `.github/workflows/scale-check.yml`, run by hand. |

A timing-sensitive check that passes once proves little. Run it several times.
