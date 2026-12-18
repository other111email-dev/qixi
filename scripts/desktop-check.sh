#!/usr/bin/env bash
# pnpm desktop:check: the desktop app's smoke test (ZHINU_SMOKE=1, apps/zhinu/desktop/main.mjs) over a throwaway
# knowledge base and settings folder, both in one temp folder that is removed when the run ends, pass or fail
# (batch 29 c2: the bare `mktemp -d` twice left two folders per run).
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/zhinu-desktop-check-XXXXXX")
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/kb" "$tmp/config"
# Not exec: the trap must run after the app quits.
ZHINU_SMOKE=1 ZHINU_KB="$tmp/kb" ZHINU_CONFIG_DIR="$tmp/config" scripts/zhinu-app.sh "$@"
