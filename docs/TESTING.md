# Testing

Run `pnpm typecheck`, `pnpm test` and `pnpm build` for every change. Then pick the check that exercises what you changed.

| Change | Check |
| --- | --- |
| A `.svelte` script | `pnpm --filter @archie/studio run check`, or the viewer's `check:svelte`. `tsc` does not read `.svelte` script bodies. |
| A `.ts` file in Studio | `pnpm typecheck`. `svelte-check` relaxes `exactOptionalPropertyTypes`. |
| The embed | `apps/viewer/e2e/element*.spec.ts` on the committed `dist/`. `recipes/smoke.mjs` opens the example pages. A synthetic `.click()` passes even when the viewer overlay swallows a real click. |
| Embed bundle size | `packages/archie-viewer/build.mjs --check`. Read `eagerGzKB`, not only the totals. |
| Anything that `packages/reader`, `render-core` or `render-mount` puts in the reader | `node packages/archie-viewer/build.mjs && pnpm sync-dist`, and commit both `dist/` folders and `dist-single/`. Studio publishes those files. CI fails when they are old. |
| Navigation and hit-testing | `apps/studio/e2e` and `apps/viewer/e2e` (CI jobs `e2e-studio` and `e2e-viewer`). |
| Publish output | `node scripts/export-fidelity.mjs` (CI job `browser-gates`). |
| Publish speed | `scripts/perf/publishrun.mjs`, end to end. A benchmark of one step can mislead by 10x. |
| Reader payload | `scripts/perf/readerrun.mjs --check` against `reader-budget.json`. |
| A Studio file that is gone after a deploy | `scripts/missing-part-drive.mjs` on built output. The dev server never raises `vite:preloadError`. |
| The front page and its fetch of the start of Studio | `scripts/front-page-drive.mjs` on `gh-pages-dist`; `scripts/lib/front-page.test.mjs` for the build. |
| Worker startup | `scripts/perf/worker-smoke.mjs`. Both worker pools fall back to serial work without an error. |
| Desktop filesystem | `fs/conformance.ts` and `tauri.test.ts`. See also [desktop development](../src-tauri/README.md). |
| Desktop shell in Rust (publish, sign-in, video) | `cargo test --lib` in `src-tauri`. The Desktop workflow runs it when desktop files change. |
| Private data in photos and recordings (`apps/studio/src/location/`) | `scripts/private-data-check.mts <folder>` on real camera files, by hand. It needs exiftool, ImageMagick and ffmpeg. The test images of the ExifTool project are a good set. |
| Scale (about 70 objects) | `.github/workflows/scale-check.yml`, run by hand. |

A timing-sensitive check that passes once proves little. Run it several times.

## When CI runs

Checks run on each open pull request, whatever its base, and on pushes to `main` and `integrate/**`. For a branch without a pull request, open a draft or start Checks by hand from the Actions tab. A pushed tag starts neither Checks nor Desktop. A pull request that conflicts with its base starts no run either.

Land a stack by fast-forward, bottom first. Each head commit is then exactly what its pull request tested, so the changed base needs no new run, and GitHub starts none. If the parent changed or was squashed, rebase the child and push. A whole green stack can land in one fast-forward to its top commit: `main` then runs once, not once per pull request.
