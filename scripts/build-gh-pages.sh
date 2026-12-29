#!/usr/bin/env bash
set -euo pipefail

REPO="Archie"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT="$ROOT/gh-pages-dist"

# ONE config source (ADR-0013 amendment): the canonical origin comes from archie.config.json —
# the same file Studio's share links and the viewer's og/sitemap emitters read. No drift possible.
ORIGIN=$(node -p "require('$ROOT/archie.config.json').canonicalOrigin")
VIEWER_PATH=$(node -p "require('$ROOT/archie.config.json').viewerPath")
case "$ORIGIN" in
  */$REPO/*) : ;;
  *) echo "✗ archie.config.json canonicalOrigin ($ORIGIN) doesn't contain /$REPO/ — fix the config or REPO before deploying"; exit 1 ;;
esac

echo "=== Building Studio (Vite SPA) ==="
cd "$ROOT/apps/studio"
# Raw vite (not `pnpm build`) for the --base flag — so run the tutorial-deck sync
# the package build script would have run; public/learn is gitignored and absent
# on a fresh CI checkout (deployed tutorial 404s without this).
node scripts/sync-learn.mjs
pnpm exec vite build --base="/$REPO/studio/"

echo "=== Building Viewer (Astro static) ==="
cd "$ROOT/apps/viewer"
SITE_BASE="/$REPO/viewer/" PUBLISH_BASE="${ORIGIN}${VIEWER_PATH}published/" PUBLIC_CANONICAL_ORIGIN="${ORIGIN}${VIEWER_PATH}" pnpm build

echo "=== Assembling deploy directory ==="
rm -rf "$OUT"
mkdir -p "$OUT"
cp -r "$ROOT/apps/studio/dist" "$OUT/studio"
cp -r "$ROOT/apps/viewer/dist" "$OUT/viewer"

echo "=== Adding the front page and the page for a wrong address ==="
node "$ROOT/scripts/front-page/build.mjs" "$OUT" "/$REPO/"

echo "=== Done: $OUT ==="
ls -la "$OUT/"
