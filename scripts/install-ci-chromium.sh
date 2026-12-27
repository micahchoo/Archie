#!/usr/bin/env bash
# Install Playwright's Chromium on a CI runner, and system libraries only if the browser misses one.
#
# `playwright install --with-deps` always runs apt: about 17 s, and once 297 s behind a slow mirror. On
# ubuntu-24.04 apt found every library already there. What it added was nine font packages.
# T3 Code asks `ldd` first in the same way (pingdotgg/t3code, .github/workflows/ci.yml,
# "Install missing Chromium system dependencies").
#
# `ldd` sees linked libraries only. One that the browser opens by name while it runs is not listed.
set -euo pipefail

pnpm exec playwright install chromium

cache="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"

# Prints each missing library. Fails if a browser is not where we look, so a renamed folder in a later
# Playwright turns the step red instead of checking nothing.
missing_libraries() {
  local name found binary libraries
  for name in chrome chrome-headless-shell; do
    found=$(find "$cache" -type f -name "$name")
    if [[ -z "$found" ]]; then
      echo "::error::no $name under $cache: its libraries were not checked" >&2
      return 1
    fi
    while IFS= read -r binary; do
      libraries=$(ldd "$binary") || { echo "::error::ldd cannot read $binary" >&2; return 1; }
      echo "checked $binary: $(wc -l <<<"$libraries") libraries" >&2
      grep 'not found' <<<"$libraries" || true
    done <<<"$found"
  done
}

missing=$(missing_libraries)
if [[ -n "$missing" ]]; then
  echo "$missing"
  pnpm exec playwright install-deps chromium
  missing=$(missing_libraries)
  if [[ -n "$missing" ]]; then
    echo "::error::still missing after install-deps: $missing"
    exit 1
  fi
fi
