---
paths:
  - "packages/archie-viewer/**"
  - "packages/reader/src/**"
tags: [bundle, performance, lazy-loading, embed]
priority: high
source: hand-written
---

# What the reader imports statically, every visitor downloads first

`packages/archie-viewer/build.mjs` builds `packages/reader` into the element that Studio publishes and the CDN serves.
Anything its entry reaches through a **static** import is on the first page of each published site and each embed.
The drawing of pictures (OpenSeadragon, about 70 KB gz) stays off that page by one line: `ViewerShell.svelte` loads
`ExhibitView.svelte` with `import()`. The parts of an exhibit (narrative, recording, finder, notes, details) load the
same way.

**This broke once, without a sign, and shipped** (found 2026-07-24). One re-export and one `instanceof` imported a value
from the lazy side. Either alone was enough: the first page was 257.9 KB gz in place of 32.7 KB.

## How to apply

- A **type-only** import of a lazy component or of `@render/mount` is safe. A value import is the leak.
- A value that both sides need goes in a small module of its own.
- The barrel of `@render/core` is on the first page. What only a lazy module uses from it lands there too, because
  esbuild puts a module that both sides need in the shared part. For something heavy, make a subpath export.
- `import()` inside core does not help by itself: while the barrel exports the same file, esbuild keeps it on the first
  page. So `build.mjs` (`withoutZip`) takes the zip code out of the barrel that the reader gets.

## The gate

`node build.mjs --check` holds **`eagerGzKB`**: the entry and all it imports statically, walked from esbuild's metafile.
It also fails when drawing code or zip code is in there, when a size grew too much, and when the committed `dist/` or `dist-single/`
is not what the source builds. `totalGzKB` cannot see a leak: it counts the lazy parts in both cases.

`bundle-size.json` changes only with `--update`. A plain build writes `dist/` and not the limits: a build that also
wrote them let a leak of 231 KB pass (2026-07, Archie-c314). Check `git diff` on that file before you commit.

After a change of source: `node packages/archie-viewer/build.mjs && pnpm sync-dist`, and commit the files.
